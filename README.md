# AI Business Assistant

AI-powered Customer Service and Back-Office Management System for online businesses.

## Overview

AI Business Assistant combines conversational customer support with order, inventory, payment and shipping management. The initial release focuses on Thai online sellers using LINE OA.

AI interprets natural-language messages, retrieves approved business information and proposes actions. The backend validates permissions, calculates prices, reserves stock and controls order state transitions. Authorized staff handle fulfillment and support exceptions; the store Owner verifies payments.

## Phase 1

- Multi-tenant store accounts: one store per Owner, invited Staff, email/password and Google sign-in, strict store isolation.
- Product catalog, SKU inventory and order management.
- LINE OA messaging, AI customer support, knowledge base and human handoff.
- Private payment evidence, manual payment verification and shipping.
- Operational dashboard and audit trail.

## Future Target Features

- Service booking and queue management for appointment-based and walk-in businesses.
- Omnichannel integration with Facebook, TikTok and Instagram, subject to platform access.
- Live-commerce order intake and verified cross-channel customer identity linkage.
- Automated payment verification through an authorized provider.
- Scheduled daily operational reports and fulfillment summaries.

See the SRS product roadmap for details. These are future development targets separate from Phase 1.

## Technology

Next.js, NestJS, TypeScript, Tailwind CSS, PostgreSQL, Prisma, Swagger, Google Identity (OIDC), LINE Messaging API, OpenAI API and Cloudflare R2.

## Documentation

- [Software Requirements Specification v1.0](docs/AI_BUSINESS_ASSISTANT_SRS_v1.0.md)
- [Engineering guidelines](AGENTS.md)

**Status:** MVP requirements defined. Implementation, integration testing and deployment verification are pending. Use synthetic demonstration data only.
