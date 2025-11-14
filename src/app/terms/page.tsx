import Head from "next/head";
import React from "react";

export default function TermsOfService(): JSX.Element {
  const lastUpdated = "November 3, 2025";
  const siteUrl = "https://review-alert.vercel.app"; // Replace with your permanent domain when ready
  const supportEmail = "admin@wimeki.com";

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 py-12 px-4 sm:px-6 lg:px-8">
      <Head>
        <title>Terms of Service — Reviews Quest</title>
        <meta
          name="description"
          content="Terms of Service for Reviews Quest: rules, responsibilities, and legal disclaimers for using the service."
        />
      </Head>

      <main className="mx-auto max-w-4xl">
        <header className="mb-8">
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">Terms of Service</h1>
          <p className="mt-2 text-sm text-gray-600">Last updated: {lastUpdated}</p>
          <p className="mt-1 text-sm text-gray-600">
            These Terms of Service apply to <a className="underline" href={siteUrl}>{siteUrl}</a> and the Reviews Quest service.
          </p>
        </header>

        <section className="space-y-8 text-sm text-gray-700">

          <div>
            <h2 className="text-xl font-semibold">1. Eligibility</h2>
            <p className="mt-2">
              You must be at least 18 years old to use Reviews Quest. By using the service, you confirm that you meet this age requirement.
              Users from anywhere in the world may sign up and use the service, subject to these Terms.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">2. Account Registration</h2>
            <p className="mt-2">
              To access Reviews Quest, you must create an account using your email and password or sign in via Google. You are responsible
              for maintaining the confidentiality of your account credentials and for all activities under your account.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">3. Services</h2>
            <p className="mt-2">
              Reviews Quest provides the ability to fetch app store reviews, analyze them, and send email notifications. Additional analytics
              features may be provided. We may update or change features at any time.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">4. Payments & Refunds</h2>
            <p className="mt-2">
              Paid plans are available via <strong>LemonSqueezy</strong>. All payment processing and refunds are handled by LemonSqueezy.
              We do not store payment information or handle financial transactions directly. Refunds are subject to LemonSqueezy&apos;s policies.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">5. Acceptable Use</h2>
            <p className="mt-2">
              You agree not to misuse the service, including but not limited to:
            </p>
            <ul className="list-disc pl-6 mt-2 space-y-1">
              <li>Sending spam or unsolicited communications via Reviews Quest.</li>
              <li>Reverse engineering, decompiling, or attempting to access the service’s underlying code.</li>
            </ul>
          </div>

          <div>
            <h2 className="text-xl font-semibold">6. Account Termination</h2>
            <p className="mt-2">
              We reserve the right to suspend or terminate accounts that violate these Terms. Users may request account deletion by
              emailing <a className="underline" href={`mailto:${supportEmail}`}>{supportEmail}</a>.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">7. Limitation of Liability</h2>
            <p className="mt-2">
              Reviews Quest and its team are not responsible for any damages, losses, or errors arising from the use of the service,
              including errors in review data, email delivery issues, or interruptions in service. You use the service at your own risk.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">8. Changes to Terms</h2>
            <p className="mt-2">
              We may update these Terms from time to time. We will post the updated Terms on this page and update the “Last updated”
              date. Continued use of the service constitutes acceptance of any changes.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold">9. Governing Law</h2>
            <p className="mt-2">
              Since Reviews Quest does not have a permanent location, these Terms are intended to be neutral and applicable worldwide.
              Any disputes will be handled in good faith, and users may contact us at <a className="underline" href={`mailto:${supportEmail}`}>{supportEmail}</a>
              to resolve issues.
            </p>
          </div>

          <div className="pt-6 border-t border-gray-200 text-gray-600 text-xs">
            <p>
              These Terms of Service were generated for Reviews Quest and reflect the current service setup as of {lastUpdated}.
            </p>
          </div>

        </section>
      </main>
    </div>
  );
}
