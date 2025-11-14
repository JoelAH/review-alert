import Head from "next/head";
import React from "react";

export default function PrivacyPolicy(): JSX.Element {
  const lastUpdated = "November 3, 2025";
  const siteUrl = "https://review-alert.vercel.app"; // Replace with your new domain when ready
  const supportEmail = "admin@wimeki.com";

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 py-12 px-4 sm:px-6 lg:px-8">
      <Head>
        <title>Privacy Policy — Reviews Quest</title>
        <meta
          name="description"
          content="Privacy Policy for Reviews Quest: how we collect, use, and protect your data."
        />
      </Head>

      <main className="mx-auto max-w-4xl">
        <header className="mb-8">
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">Privacy Policy</h1>
          <p className="mt-2 text-sm text-gray-600">Last updated: {lastUpdated}</p>
          <p className="mt-1 text-sm text-gray-600">
            This Privacy Policy applies to <a className="underline" href={siteUrl}>{siteUrl}</a> and the Reviews Quest
            service.
          </p>
        </header>

        <section className="space-y-8 text-sm text-gray-700">
          <div>
            <h2 className="text-xl font-semibold">1. Introduction</h2>
            <p className="mt-2">
              Reviews Quest (&quot;we&quot;, &quot;us&quot;, &quot;our&quot;) provides a service that fetches reviews from app stores, analyzes them,
              and sends email notifications about new reviews. This Privacy Policy explains how we collect, use, and
              protect information when you use our website and service at <a className="underline" href={siteUrl}>{siteUrl}</a>.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">2. Information We Collect</h2>

            <h3 className="mt-4 font-medium">2.1 Information You Provide</h3>
            <ul className="list-disc pl-6 mt-2 space-y-1">
              <li>Your name, email address, and password when signing up.</li>
              <li>Account credentials if you sign in using Google.</li>
              <li>Connected app details such as app IDs or tokens (for Google Play, Apple App Store, or Chrome Web Store).</li>
              <li>The destination email where notifications will be sent.</li>
            </ul>

            <h3 className="mt-4 font-medium">2.2 Information Collected Automatically</h3>
            <ul className="list-disc pl-6 mt-2 space-y-1">
              <li>Device and browser information (IP, OS, browser type).</li>
              <li>Usage data like page visits, clicks, and features used.</li>
              <li>Cookies to improve your experience and remember preferences.</li>
            </ul>

            <h3 className="mt-4 font-medium">2.3 Information from Third Parties</h3>
            <p className="mt-2">
              When you connect Reviews Quest to app store services, we may access authorized review data to deliver
              analytics and notifications. We do not collect any private data beyond what’s necessary to fetch public or
              authorized reviews.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">3. How We Use Your Information</h2>
            <ul className="list-disc pl-6 mt-2 space-y-1">
              <li>To fetch and analyze your app’s public reviews.</li>
              <li>To send you notifications via email about new reviews or analytics.</li>
              <li>To manage your account and authentication (email or Google sign-in).</li>
              <li>To operate and improve the Reviews Quest service.</li>
              <li>To monitor usage and detect abuse or technical issues.</li>
            </ul>
          </div>

          <div>
            <h2 className="text-xl font-semibold">4. Payments</h2>
            <p className="mt-2">
              Payments are securely handled by <strong>LemonSqueezy</strong>. We do not collect or store any payment
              details. LemonSqueezy’s own privacy policy governs how your payment data is handled.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">5. How We Share Information</h2>
            <p className="mt-2">
              We do not sell your personal information. We only share data in limited cases:
            </p>
            <ul className="list-disc pl-6 mt-2 space-y-1">
              <li>
                With trusted service providers such as <strong>Mailjet</strong> (for emails), <strong>Vercel</strong> and
                <strong> AWS</strong> (for hosting), and <strong>Google Analytics</strong> (for analytics).
              </li>
              <li>When required by law or to protect our rights and users.</li>
              <li>If Reviews Quest undergoes a merger or acquisition, data may be transferred to the new owner.</li>
            </ul>
          </div>

          <div>
            <h2 className="text-xl font-semibold">6. Data Retention</h2>
            <p className="mt-2">
              We retain your data as long as you have an active account. If you delete your account or request deletion,
              we will remove your personal data from our systems except where retention is required by law or legitimate
              business purposes.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">7. Security</h2>
            <p className="mt-2">
              We use HTTPS encryption and other reasonable safeguards to protect your information. However, no system is
              100% secure. If you suspect a data breach, please contact us immediately.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">8. Google Analytics</h2>
            <p className="mt-2">
              We use Google Analytics to understand how users interact with our service. Google Analytics collects
              anonymous data about your visits (such as pages viewed and time spent). You can opt out by using Google’s
              opt-out browser add-on.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">9. Cookies</h2>
            <p className="mt-2">
              We use cookies to remember user preferences and enhance performance. You can disable cookies in your browser
              settings, though some features may not work properly without them.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">10. International Access</h2>
            <p className="mt-2">
              Reviews Quest is available worldwide. Data may be transferred and processed on servers located in different
              countries (including the United States) where privacy laws may differ from yours. We take reasonable steps
              to protect your information during such transfers.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">11. Your Rights</h2>
            <p className="mt-2">
              You can request to access or delete your data by emailing us at <a className="underline" href={`mailto:${supportEmail}`}>{supportEmail}</a>.
              We will process your request as required by applicable data protection laws.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">12. Changes to This Policy</h2>
            <p className="mt-2">
              We may update this Privacy Policy from time to time. When we make significant changes, we’ll update the
              “Last updated” date at the top and notify you if necessary.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">13. Contact Us</h2>
            <p className="mt-2">
              If you have any questions about this Privacy Policy, contact us at <a className="underline" href={`mailto:${supportEmail}`}>{supportEmail}</a>.
            </p>
          </div>

          <div className="pt-6 border-t border-gray-200 text-gray-600 text-xs">
            <p>
              This Privacy Policy was prepared for Reviews Quest and reflects the current setup as of {lastUpdated}. Replace the domain variable
              when you move to your permanent website.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
