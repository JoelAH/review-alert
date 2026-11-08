import { UserModel } from "@libs/models/user";
import { ReviewModel } from "@libs/models/review";
import { SubscriptionModel } from "@libs/models/subscription";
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
        const subscription = await SubscriptionModel.findOne({ uid: user.uid });
        const isPro = subscription?.status === "active" 
            || (subscription?.status === "cancelled" && !!subscription.expiresAt && new Date(subscription.expiresAt) > new Date());
        const apps = isPro ? user.apps : user.apps.slice(0, 1);
        const newReviews: { id: string; text: string; }[] = [];
        for (const app of apps) {
            let reviews: { name: string, rating: number, date: Date, comment: string }[] = [];
            switch (app.store) {
                case 'ChromeExt':
                    reviews = await getChromeReviews(app.appId);
                    break;
                case 'GooglePlay':
                    reviews = await getPlayStoreReviews(app.appId);
                    break;
                case 'AppleStore':
                    reviews = await getAppStoreReviews(app.appId);
                    break;
            }

            for (const review of reviews) {
                const savedReviews = await ReviewModel.find({ user: user._id, appId: app._id, name: review.name, date: review.date }, null, { limit: 1 });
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

async function getChromeReviews(fullAppId: string): Promise<{ name: string, rating: number, date: Date, comment: string }[]> {
    const response = await axios.get(`https://chrome.google.com/webstore/detail/${fullAppId}/reviews`);
    const root = parse(response.data);

    const all = root.querySelectorAll('section.T7rvce');
    if (!all.length) return [];

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 1);

    const results: { name: string, rating: number, date: Date, comment: string }[] = [];
    for (const section of all) {
        const info = section.querySelector('h3')?.childNodes;
        const text = section.querySelector('p');
        if (!info || info.length < 3 || !text) continue;

        const reviewDate = new Date(info[2].rawText || new Date());
        if (reviewDate < cutoff) continue;

        results.push({
            name: info[0].rawText,
            rating: Number(info[1]['rawAttrs'].split('title="')[1].split(' ')[0]),
            date: reviewDate,
            comment: text.rawText
        });
    }

    return results;
}

async function getPlayStoreReviews(fullAppId: string): Promise<{ name: string, rating: number, date: Date, comment: string }[]> {
    const all = await gplay.reviews({
        appId: fullAppId,
        sort: (gplay.sort as any).NEWEST,
        num: 10
    });

    if (!all?.data?.length) return [];

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 1);

    const results: { name: string, rating: number, date: Date, comment: string }[] = [];
    for (const entry of all.data) {
        const reviewDate = new Date(entry.date || new Date());
        if (reviewDate < cutoff) continue;

        results.push({
            name: entry.userName,
            rating: entry.score,
            date: reviewDate,
            comment: entry.text
        });
    }

    return results;
}

async function getAppStoreReviews(fullAppId: string): Promise<{ name: string, rating: number, date: Date, comment: string }[]> {
    const all = await appStoreScraper.reviews({
        id: fullAppId,
        sort: appStoreScraper.sort.RECENT
    });

    if (!all?.length) return [];

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 1);

    const results: { name: string, rating: number, date: Date, comment: string }[] = [];
    for (const entry of all) {
        const reviewDate = new Date(entry.updated || new Date());
        if (reviewDate < cutoff) continue;

        results.push({
            name: entry.userName,
            rating: entry.score,
            date: reviewDate,
            comment: entry.text
        });
    }

    return results;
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