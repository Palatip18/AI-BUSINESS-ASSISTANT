# AI Business Assistant

AI-powered Customer Service and Back-Office Management System. Phase 1 serves Thai online sellers; future extensions support service appointments and queues.

DevNest graduation project — SRS v1.0 submission candidate, awaiting TA acceptance. The new application is not yet implemented. Combines the order-management workflow of OrderFlow Admin OS and the conversational, tool-based support design of AI Customer Support.

- [SRS v1.0](docs/AI_BUSINESS_ASSISTANT_SRS_v1.0.md)
- [Agent instructions](AGENTS.md)
- Source references: [OrderFlow Admin OS](https://github.com/Palatip18/orderflow-admin-os), [AI Customer Support](https://github.com/Palatip18/ai-customer-support)

Planned stack: Next.js, NestJS, PostgreSQL, Prisma, LINE Messaging API, OpenAI API, Cloudflare R2, Google Identity (OIDC). Phase 1 focuses on LINE, AI-assisted sales/support, stock reservation, human payment review, shipping and operational dashboard. No production readiness or inherited test results claimed.

After TA accepts the revised project, prepare ERD/Figma and implement against the SRS. Keep secrets out of Git and use synthetic demo data. No additional spending without Owner approval.
