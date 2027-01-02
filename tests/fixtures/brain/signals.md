---
require_source_url: true
require_signal_date: true
signals:
  - type: contract_deployment
    rank: 1
    weight: 20
    criteria: New public repo or deployment
  - type: launch_or_funding
    rank: 2
    weight: 18
    criteria: Dated product launch or funding announcement
    aliases: [launch, funding]
  - type: security_hiring
    rank: 3
    weight: 16
    criteria: Open engineering or security role
  - type: new_security_leader
    rank: 4
    weight: 14
    criteria: Announced new CTO, CISO or Head of Security
  - type: leadership_post
    rank: 5
    weight: 12
    criteria: Public post by a founder or engineering lead
  - type: category_incident
    rank: 6
    weight: 8
    criteria: Publicly reported incident affecting the same category
freshness:
  - { max_age_days: 14, timing: 25 }
  - { max_age_days: 30, timing: 15 }
  - { max_age_days: 60, timing: 7 }
stale_after_days: 60
strength:
  first_hand: 14
  reported: 10
  inferred: 4
  per_extra_signal: 2
  max_extra: 6
source:
  company_domain: 15
  other: 5
  groups:
    - { name: code_host, score: 13, hosts: [github.com, gitlab.com] }
    - { name: news, score: 11, hosts: [techcrunch.com, reuters.com, bloomberg.com] }
    - { name: social, score: 7, hosts: [x.com, twitter.com, linkedin.com] }
---

# Buying signals

No link, no signal. Every signal needs a public http(s) URL and a date.
