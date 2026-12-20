# AppReviewQuest

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

App owners investigating customer feedback from Google Play, Apple App Store and Chrome Web Store.

## Product Purpose

Collect, categorize and manage reviews; incrementally add evidence-grounded product feedback investigation and owner-approved actions.

## Capabilities and Constraints

Existing Next.js/MUI frontend, Firebase authentication, TypeScript Lambda backend and MongoDB. Preserve existing behavior and customer data. Keep heavy processing outside Next.js. Hosting and services should remain free or near-free. AI spending is explicitly bounded. Tenant/application authorization is enforced by backend services. Implemented capabilities and pending gates are tracked in the root IMPLEMENTATION_PLAN.md.

## Product Principles

- Show source evidence and distinguish sampled findings from exact stored-data counts.
- Explain insufficient evidence without inventing facts.
- Keep consequential actions under explicit owner approval.
- Maintain a cohesive workspace visual system while reusing existing services and infrastructure. The user authorized a dashboard redesign on 2026-12-13.

## Evidence on Hand

Synthetic upload/extraction was live-verified; semantic review retrieval has prior evaluation fixtures. New assistant and agent behavior must not be presented as live-validated until verified. No testimonials or measured assistant performance claims are supplied.
