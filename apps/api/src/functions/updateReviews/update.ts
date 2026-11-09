import { UserModel } from "@libs/models/user";
import { Types } from "mongoose";
import axios from 'axios';
import { parse } from 'node-html-parser';
import { ReviewModel } from "@libs/models/review";
import gplay from "google-play-scraper";
import appStoreScraper from 'app-store-scraper';
import { analyzeReviews } from '@libs/services/review-analysis';
import { safeAIError } from '@libs/ai/errors';
import { RequestError } from '@libs/security/auth';

export async function update(updatedIds: string[], actorUid: string, deadlineAt?: number): Promise<{ processed: string[] }> {
    if (!Array.isArray(updatedIds) || !updatedIds.length || updatedIds.length > 10 ||
        updatedIds.some(id => typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) || new Set(updatedIds.map(id => id.toLowerCase())).size !== updatedIds.length) {
        throw new RequestError('Invalid app IDs', 400);
    }
    const user = await UserModel.findOne({ uid: actorUid });
    if (!user) throw new RequestError('User not found', 404);
    const apps = updatedIds.map(id => user.apps.find(app => app._id.toString() === id.toLowerCase()));
    if (apps.some(app => !app)) throw new RequestError('App access denied', 403);
    const processed: string[] = [];
    for (const app of apps) {
        let comments: { comment: string; id: string }[] = [];
        switch (app.store) {
            case 'ChromeExt': comments = await getChromeReviews(user._id.toString(), app._id.toString(), app.appId); break;
            case 'GooglePlay': comments = await getPlayStoreReviews(user._id.toString(), app._id.toString(), app.appId); break;
            case 'AppleStore': comments = await getAppStoreReviews(user._id.toString(), app._id.toString(), app.appId); break;
            default: throw new RequestError('Unsupported store', 400);
        }
        processed.push(app._id.toString());
        try {
            await analyzeReviews(comments.map(c => ({ id: c.id, text: c.comment, appId: app._id.toString() })), {
                tenantId: user._id.toString(), actorUid: user.uid, appIds: [app._id.toString()], deadlineAt,
            });
        } catch (error) {
            console.error('review_analysis_failed', { code: safeAIError(error) });
        }
    }
    return { processed };
}

async function getChromeReviews(userId: string, appId: string, fullAppId: string) {
    const commentMap: { comment: string, id: any }[] = [];
    const response = await axios.get(`https://chrome.google.com/webstore/detail/${fullAppId}/reviews`);
    const root = parse(response.data);

    const all = root.querySelectorAll('section.T7rvce');
    let count = 1;
    for (const r of all) {
        const info = r.querySelector('h3').childNodes;
        const text = r.querySelector('p');

        const newReview = new ReviewModel({
            user: new Types.ObjectId(userId),
            appId: new Types.ObjectId(appId),
            name: info[0].rawText,
            comment: text.rawText,
            date: new Date(info[2].rawText || new Date()),
            rating: Number(info[1]['rawAttrs'].split('title="')[1].split(' ')[0]),
            analysisStatus: 'pending',
            createdAt: new Date()
        });
        const saved = await newReview.save();
        commentMap.push({
            comment: text.rawText,
            id: saved._id.toString()
        });
        count++;
        if (count >= 11) break;
    }

    return commentMap;
}

async function getPlayStoreReviews(userId: string, appId: string, fullAppId: string) {
    const commentMap: { comment: string, id: any }[] = [];
    const all = await gplay.reviews({
        appId: fullAppId,
        sort: (gplay.sort as any).NEWEST,
        num: 10
    });
    if (!all?.data?.length) return [];
    for (const r of all.data) {
        const newReview = new ReviewModel({
            user: new Types.ObjectId(userId),
            appId: new Types.ObjectId(appId),
            name: r.userName,
            comment: r.text,
            date: new Date(r.date || new Date()),
            rating: r.score,
            analysisStatus: 'pending',
            createdAt: new Date()
        });
        const saved = await newReview.save();
        commentMap.push({
            comment: r.text,
            id: saved._id.toString()
        });
    }

    return commentMap;
}

async function getAppStoreReviews(userId: string, appId: string, fullAppId: string) {
    const commentMap: { comment: string, id: any }[] = [];
    const all = await appStoreScraper.reviews({
        id: fullAppId,
        sort: appStoreScraper.sort.RECENT
    })
    if (!all?.length) return [];

    let count = 1;
    for (const r of all) {
        const newReview = new ReviewModel({
            user: new Types.ObjectId(userId),
            appId: new Types.ObjectId(appId),
            name: r.userName,
            comment: r.text,
            date: new Date(r.updated || new Date()),
            rating: r.score,
            analysisStatus: 'pending',
            createdAt: new Date()
        });
        const saved = await newReview.save();
        commentMap.push({
            comment: r.text,
            id: saved._id.toString()
        });
        count++;
        if (count >= 11) break;
    }

    return commentMap;
}
