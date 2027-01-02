---
min_score: 60
segments:
  - id: web3_contracts
    label: Web3 smart contract teams
    match: [web3, defi, crypto, blockchain, smart-contracts, protocol, dao, nft]
    fit: 20
    offer: Example Mail
  - id: pre_launch
    label: Pre-launch teams
    match: [pre-mainnet, testnet, token-launch, listing, fundraising]
    fit: 20
    offer: Example Mail
  - id: ai_built_apps
    label: AI-built app startups
    match: [ai-agents, ai, ai-apps, vibe-coded, agents]
    fit: 16
    offer: Example Mail
  - id: fintech_saas
    label: Fintech and SaaS teams
    match: [fintech, saas, payments, banking]
    fit: 14
    offer: Example Mail
disqualifiers:
  - id: suppressed_domain
    reason: Domain is on the suppression list
    kind: suppressed_domain
  - id: audit_competitor
    reason: Direct audit or scanner competitor
    segments: [audit-firm, security-audit, smart-contract-audit, security-scanner, security-vendor]
    keywords: [audit firm, auditing firm, security audits for, smart contract auditor, security review services, security review product, vulnerability scanner, smart contract scanner]
  - id: existing_customer
    reason: Existing customer
    domains: []
  - id: no_shipped_code
    reason: No shipped code to review
    segments: [idea-stage, no-code-shipped, pre-product]
    keywords: [whitepaper only, no code shipped, no product yet]
---

# Example Mail ICP

Fictional test ICP for Example Mail. Not a live product.
