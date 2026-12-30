---
min_score: 60
segments:
  - id: web3_contracts
    label: Web3 smart contract teams
    match: [web3, defi, crypto, blockchain, smart-contracts, protocol, dao, nft]
    fit: 20
    offer: Web5 Audit
  - id: pre_launch
    label: Pre-mainnet, listing or fundraise teams
    match: [pre-mainnet, testnet, token-launch, listing, fundraising]
    fit: 20
    offer: Web5 Audit
  - id: ai_built_apps
    label: AI-built and vibe-coded app startups
    match: [ai-agents, ai, ai-apps, vibe-coded, agents]
    fit: 16
    offer: Frontend protection and secure code review
  - id: fintech_saas
    label: Fintech and SaaS needing pentest or post-quantum readiness
    match: [fintech, saas, payments, banking]
    fit: 14
    offer: Penetration testing, secure code review, post-quantum tools
disqualifiers:
  - id: suppressed_domain
    reason: Domain is on the suppression list
    kind: suppressed_domain
  - id: audit_competitor
    reason: Direct audit or scanner competitor
    segments: [audit-firm, security-audit, smart-contract-audit, security-scanner, security-vendor]
    keywords: [audit firm, auditing firm, security audits for, smart contract auditor, security review services, security review product, vulnerability scanner, smart contract scanner]
  - id: existing_customer
    reason: Existing Knox Labs customer
    domains: []
  - id: no_shipped_code
    reason: No shipped code to review
    segments: [idea-stage, no-code-shipped, pre-product]
    keywords: [whitepaper only, no code shipped, no product yet]
---

# Knox Labs ICP

Knox Labs is the security lab behind Web5 Audit. Target teams that ship code and have a public reason to check it now.

## Verifiable criteria

- **Web3 contracts:** a public Solidity, Rust, Move or other supported contract repo, or a deployed contract address.
- **Pre-launch:** a dated announcement of mainnet, testnet, token listing or a funding round.
- **AI-built apps:** a live web app or agent shipped by a small team, with a public launch or repo.
- **Fintech and SaaS:** a live product handling payments or customer data, or public hiring for security roles.

## Competitive alternatives

- Shipping code without an audit.
- Waiting on a manual-only audit queue.
- Generic static linters that flag issues without fix guidance.

## What Knox Labs offers today

Web5 Audit scans 10+ contract languages and returns severity-graded findings with suggested fixes. Knox Labs also provides penetration testing, secure code review, detection ops, incident response, frontend protection and post-quantum tools.

## Scoring

Fit is worth up to 40 points: up to 20 from the segment and up to 20 from the signal. Accounts below `min_score` or outside these segments are held. Add customer domains under `existing_customer`.
