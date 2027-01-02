---
min_score: 60
segments:
  - id: b2b_saas
    label: B2B SaaS teams
    match: [b2b, saas, b2b-saas]
    fit: 16
    offer: "TODO: replace with your product name"
  - id: operations_led
    label: Operations-led B2B teams
    match: [operations, ops, platform]
    fit: 14
    offer: "TODO: replace with your product name"
disqualifiers:
  - id: suppressed_domain
    reason: Domain is on the suppression list
    kind: suppressed_domain
  - id: no_shipped_product
    reason: No shipped product to evaluate
    segments: [idea-stage, pre-product]
    keywords: [no product yet, idea stage]
  # TODO: add your own disqualifiers (competitors, existing customers).
---

# Starter ICP

This file is a product-agnostic template. Configure your product in Onboarding, then replace the segments, match terms and offers with your own ICP.

Target teams with a public reason to evaluate your product now.

## Competitive alternatives

- TODO: list what the buyer would otherwise choose.

## What this workspace offers today

TODO: describe only capabilities that exist today. Pitch nothing until Onboarding or Brain proof is configured.
