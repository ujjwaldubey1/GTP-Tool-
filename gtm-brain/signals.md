---
require_source_url: true
require_signal_date: true
signals:
  - type: contract_deployment
    rank: 1
    weight: 20
    criteria: New contract deployment on a block explorer or a new public contract repo
  - type: launch_or_funding
    rank: 2
    weight: 18
    criteria: Dated mainnet, listing, product launch or funding announcement
    aliases: [launch, funding]
  - type: security_hiring
    rank: 3
    weight: 16
    criteria: Open smart contract or security engineering role
  - type: new_security_leader
    rank: 4
    weight: 14
    criteria: Announced new CTO, CISO or Head of Security
  - type: leadership_post
    rank: 5
    weight: 12
    criteria: Public post by a founder or engineering lead about shipping or security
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
    - { name: code_host, score: 13, hosts: [github.com, gitlab.com, etherscan.io, basescan.org, arbiscan.io, solscan.io, aptoscan.com, suiscan.xyz] }
    - { name: news, score: 11, hosts: [coindesk.com, theblock.co, decrypt.co, blockworks.co, cointelegraph.com, techcrunch.com, reuters.com, bloomberg.com, fortune.com, axios.com] }
    - { name: social, score: 7, hosts: [x.com, twitter.com, linkedin.com, medium.com, mirror.xyz, substack.com, reddit.com] }
---

# Buying signals

No link, no signal. Every signal needs a public http(s) URL and a date.

Qualification scores each signal out of 100 and keeps the best one:

- Fit (40): segment fit from `icp.md` plus the signal `weight`.
- Timing (25): full credit within 14 days, partial through 30, low through 60.
- Strength (20): evidence quality plus a small bonus for other fresh signals.
- Source (15): the company's own site scores highest.

Signals older than `stale_after_days` are stale and are not scored. An account with no fresh signal is held with a score of 0.
