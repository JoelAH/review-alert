import type { Metadata } from 'next';
import { checkAuth } from "@/lib/services/middleware";
import LoginClient from "./client";

export const metadata: Metadata = { title: 'Log in', robots: { index: false, follow: true } };

export default async function LoginPage() {
    return <LoginClient />
}