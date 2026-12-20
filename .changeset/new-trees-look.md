---
"hopwalk": patch
---

When a function you gave hopwalk fails, such as the `read` of your own proxy, you now get its error. It comes through `onWarning` as the new warning `UNEXPECTED_ERROR`, once for each function.
