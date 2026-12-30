---
entries:
  - type: domain
    value: example-audit-competitor.example
    reason: "EXAMPLE: direct audit competitor (placeholder)"
  - type: domain
    value: example-scanner-competitor.example
    reason: "EXAMPLE: direct scanner competitor (placeholder)"
  - type: domain
    value: example-customer.example
    reason: "EXAMPLE: existing customer (placeholder)"
  - type: email
    value: optout@example-person.example
    reason: "EXAMPLE: opt-out (placeholder)"
---

# Suppression

List every domain or email Knox Labs must not contact: competitors, customers and opt-outs.

The entries above are placeholders on reserved `.example` domains. Replace them with real ones confirmed by the founder.

- Entries are copied into the database before every qualification and enrichment run.
- Entries added in the app are kept.
- Deleting an entry here does not remove it from the database.
