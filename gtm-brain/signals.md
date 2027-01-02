---
require_source_url: true
require_signal_date: true
signals:
  - type: launch_or_funding
    rank: 1
    weight: 18
    criteria: Dated product launch or funding round
    aliases: [launch, funding, product_launch, funding_round]
  - type: hiring
    rank: 2
    weight: 16
    criteria: Hiring surge for the target roles in this workspace
    aliases: [hiring_surge]
  - type: new_leader
    rank: 3
    weight: 14
    criteria: Announced key executive hire in the buying function
    aliases: [key_executive_hire]
  - type: leadership_post
    rank: 4
    weight: 12
    criteria: Public tech-stack, expansion or shipping news from a founder or functional lead
    aliases: [stack_expansion]
  - type: category_incident
    rank: 5
    weight: 8
    criteria: Publicly reported incident in the same category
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
    - { name: news, score: 11, hosts: [techcrunch.com, reuters.com, bloomberg.com, fortune.com, axios.com] }
    - { name: social, score: 7, hosts: [x.com, twitter.com, linkedin.com, medium.com, substack.com] }
---

# Buying signals

No link, no signal. Every signal needs a public http(s) URL and a date.

These are universal B2B starter signals. Replace the criteria with the events that matter for your product.

Qualification scores each signal out of 100 and keeps the best one:

- Fit (40): segment fit from `icp.md` plus the signal `weight`.
- Timing (25): full credit within 14 days, partial through 30, low through 60.
- Strength (20): evidence quality plus a small bonus for other fresh signals.
- Source (15): the company's own site scores highest.

Signals older than `stale_after_days` are stale and are not scored. An account with no fresh signal is held with a score of 0.
