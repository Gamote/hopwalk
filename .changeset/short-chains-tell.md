---
"hopwalk": patch
---

A new warning, `FORWARDED_FOR_TOO_HIGH`, tells you when a proxy adds fewer addresses to `X-Forwarded-For` than its `forwardedFor` says. With such a number, a visitor who sends a made-up header can choose their address.
