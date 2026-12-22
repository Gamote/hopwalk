---
"hopwalk": patch
"@hopwalk/proxy-aws-alb": patch
---

A proxy can now repeat: with `repeats: true` on `proxy`, `awsAlb` or `defineProxy`, requests may pass any number of your proxies in the same network, as in a Kubernetes cluster. Until now each needed an entry of its own, and one more than you listed was taken for the visitor. The address is `WEAK`, unless `treatAsStrong` says that nothing else has an address there. Read [when it is safe](https://github.com/Gamote/hopwalk/blob/main/docs/reference/settings.md#repeats) first: the outermost proxy has to see the visitor's own address.
