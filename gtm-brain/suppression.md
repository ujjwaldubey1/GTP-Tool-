---
entries:
  - type: domain
    value: example-competitor.example
    reason: "EXAMPLE: competitor placeholder on a reserved .example domain"
  - type: domain
    value: example-customer.example
    reason: "EXAMPLE: customer placeholder on a reserved .example domain"
  - type: email
    value: optout@example-person.example
    reason: "EXAMPLE: opt-out placeholder on a reserved .example domain"
---

# Suppression

List every domain or email this workspace must not contact: competitors, customers and opt-outs.

The entries above are placeholders on reserved `.example` domains. Replace them with real ones confirmed by the operator.

- Entries are copied into the database before every qualification and enrichment run.
- Entries added in the app are kept.
- Deleting an entry here does not remove it from the database.
