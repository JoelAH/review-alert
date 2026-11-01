import type { Metadata } from 'next';
import { checkAuth } from "@/lib/services/middleware";
import SignupClient from "./client";

export const metadata: Metadata = { title: 'Create your account', robots: { index: false, follow: true } };

export default async function SignupPage() {
    return <SignupClient />
}