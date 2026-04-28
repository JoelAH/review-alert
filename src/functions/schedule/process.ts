import { UserModel } from "@libs/models/user";
import { ReviewModel } from "@libs/models/review";
// @ts-ignore
import gplay from "google-play-scraper";
import appStoreScraper from 'app-store-scraper';
import { parse } from 'node-html-parser';
import axios from 'axios';
import { classifyReviews } from "@libs/services/classify";
import { AuditLogModel } from "@libs/models/audit-log";
import { Types } from "mongoose";

const EMAIL_URL = process.env["EMAIL_URL"];
const EMAIL_API_KEY = process.env["EMAIL_API_KEY"];

export async function processApps(): Promise<void> {
    const processed = { apps: 0, users: 0 };
    const users = await UserModel.find({});
    for (const user of users) {
        const apps = user.apps.slice(0, 3);
        const newReviews: { id: string; text: string; }[] = [];
        for (const app of apps) {
            let review: { name: string, rating: number, date: Date, comment: string } | null = null;
            switch (app.store) {
                case 'ChromeExt':
                    review = await getChromeReview(app.appId);
                    break;
                case 'GooglePlay':
                    review = await getPlayStoreReview(app.appId);
                    break;
                case 'AppleStore':
                    review = await getAppStoreReview(app.appId);
                    break;
            }

            if (review) {
                const savedReviews = await ReviewModel.find({ user: user._id, appId: app._id, name: review.name }, null, { sort: { date: -1 }, limit: 10 });
                const found = savedReviews.length > 0;
                if (!found) {
                    const newReview = new ReviewModel({
                        user: user._id,
                        appId: app._id,
                        name: review.name,
                        comment: review.comment,
                        date: review.date,
                        rating: review.rating,
                        createdAt: new Date()
                    });
                    await newReview.save();
                    newReviews.push({ id: newReview._id.toString(), text: review.comment });

                    await AuditLogModel.create({
                        user: user._id,
                        reviewId: newReview._id,
                        appId: app._id,
                        event: 'REVIEW_CREATED',
                        status: 'SUCCESS',
                        message: `New review saved from ${app.store}`,
                        meta: { store: app.store, rating: review.rating, reviewer: review.name }
                    });
                }
            }
            processed.apps++;
        }

        try {
            const classifieds = await classifyReviews(newReviews);
            for (const classified of classifieds) {
                const classifiedReview = await ReviewModel.findOne(
                    { _id: new Types.ObjectId(classified.id) }
                );

                await ReviewModel.updateOne(
                    { _id: new Types.ObjectId(classified.id) },
                    {
                        sentiment: classified.sentiment,
                        priority: classified.priority,
                        quest: classified.category,
                        summary: classified.summary
                    }
                );
                if (classifiedReview) {
                    await sendNotification(user.email, { name: classifiedReview.name, date: classifiedReview.date, score: classifiedReview.rating, text: classifiedReview.comment, sentiment: classified.sentiment, priority: classified.priority, quest: classified.category });
                }
                
                await AuditLogModel.create({
                    user: user._id,
                    reviewId: new Types.ObjectId(classified.id),
                    event: 'REVIEW_CLASSIFIED',
                    status: 'SUCCESS',
                    message: `Classified as ${classified.sentiment} / ${classified.category} / ${classified.priority}`,
                    meta: { sentiment: classified.sentiment, category: classified.category, priority: classified.priority, summary: classified.summary }
                });
            }
        } catch (e) {
            console.log(`Classification failed for user ${user._id}:`, e);

            await AuditLogModel.create({
                user: user._id,
                event: 'REVIEW_CLASSIFICATION_FAILED',
                status: 'ERROR',
                message: e instanceof Error ? e.message : String(e),
                meta: { reviewIds: newReviews.map(r => r.id) }
            });
        }
        processed.users++
    }

    console.log(`Finished processing ${processed.users} users & ${processed.apps} apps`)
}

async function getChromeReview(fullAppId: string): Promise<{ name: string, rating: number, date: Date, comment: string } | null> {
    const response = await axios.get(`https://chrome.google.com/webstore/detail/${fullAppId}/reviews`);
    const root = parse(response.data);

    const all = root.querySelectorAll('section.T7rvce');
    if (!all.length) return null;

    const info = all[0].querySelector('h3').childNodes;
    const text = all[0].querySelector('p');

    const d = new Date();
    d.setDate(d.getDate() - 1);
    if (new Date(info[2].rawText || new Date()) < d) return null;

    return {
        name: info[0].rawText,
        rating: Number(info[1]['rawAttrs'].split('title="')[1].split(' ')[0]),
        date: new Date(info[2].rawText || new Date()),
        comment: text.rawText
    }
}

async function getPlayStoreReview(fullAppId: string) {
    const all = await gplay.reviews({
        appId: fullAppId,
        sort: (gplay.sort as any).NEWEST,
        num: 1
    });

    if (!all?.data?.length) return null;

    const d = new Date();
    d.setDate(d.getDate() - 1);
    if (new Date(all.data[0].date || new Date()) < d) return null;

    return {
        name: all.data[0].userName,
        rating: all.data[0].score,
        date: new Date(all.data[0].date || new Date()),
        comment: all.data[0].text
    }
}

async function getAppStoreReview(fullAppId: string) {
    const all = await appStoreScraper.reviews({
        id: fullAppId,
        sort: appStoreScraper.sort.RECENT
    })

    if (!all?.length) return null;

     const d = new Date();
    d.setDate(d.getDate() - 1);
    if (new Date(all[0].updated || new Date()) < d) return null;

    return {
        name: all[0].userName,
        rating: all[0].score,
        date: new Date(all[0].updated || new Date()),
        comment: all[0].text
    }
}

async function sendNotification(email: string, review: { name: string, date: Date, score: number, text: string, sentiment?: string, quest?: string, priority?: string }) {
    const { name, date, score, text, sentiment, quest, priority } = review;
    try {
        // @ts-ignore
        await fetch(EMAIL_URL, {
            method: "POST",
            body: JSON.stringify({
                to: email,
                subject: "You have a new review for your app",
                message: `A new review was posted to one of your apps. Details:
                    name: ${name},
                    date: ${date.toISOString()},
                    score: ${score},
                    sentiment: ${sentiment || ''},
                    quest: ${quest || ''},
                    priority: ${priority || ''}
                    comment: ${text}`,
                from: {
                    name: "App Review Alert",
                    email: "admin@wimeki.com",
                },
            }),
            headers: {
                "Content-Type": "application/json",
                "x-api-key": EMAIL_API_KEY || '',
            },
        });
    }
    catch (e) {
        console.log('error sending email');

        await AuditLogModel.create({
            event: 'NOTIFICATION_FAILED',
            status: 'ERROR',
            message: e instanceof Error ? e.message : String(e),
            meta: { email }
        });
    }
}