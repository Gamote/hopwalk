## 0.1.1

### Patch Changes

- When a function you gave hopwalk fails, such as the `read` of your own proxy, you now get its error. It comes through `onWarning` as the new warning `UNEXPECTED_ERROR`, once for each function.

- An `onWarning` function that is `async` and fails no longer stops your app.

- A proxy with `edge: true` no longer accepts addresses that no visitor can have: `198.18.0.0/15`, `192.0.0.0/24` and `2001:2::/48`. `specialRanges.documentation` now includes `3fff::/20`.
