---
"hopwalk": patch
---

A new warning, `MOST_REQUESTS_WITHOUT_ADDRESS`, tells you when more than half of the requests that name a visitor end without an address, for example after your load balancer got new addresses. It says where they stopped and names up to three private addresses that connected. It is the only warning that comes again, at most every 10 minutes, for as long as it is true.
