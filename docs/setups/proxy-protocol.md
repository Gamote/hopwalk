# PROXY protocol

The PROXY protocol sends the visitor's address ahead of the request, outside the headers. Node doesn't read it, so let a reverse proxy do that and write the address in a header. In nginx:

```nginx
listen 80 proxy_protocol;
proxy_set_header X-Forwarded-For "$http_x_forwarded_for, $proxy_protocol_addr";
```

The second line keeps the header that arrived and adds the address from the PROXY protocol at its end. Let only the load balancer reach that port, since anyone else could send any address they like.

Then use the settings for [nginx](nginx.md). The load balancer itself doesn't go in the list, because nginx has already read what it sent. A CDN in front of the load balancer does, as the second one after nginx.

If your own code reads the PROXY protocol, declare the load balancer like this and [pass the address on](../frameworks/another-framework.md#pass-on-a-proxy-protocol-address):

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "load-balancer",
      trust: ["10.10.0.0/20"], // the addresses the load balancer connects from
      reads: { proxyProtocol: true },
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

The address is `WEAK`, or `STRONG` if you can promise with `exclusive` that only the load balancer connects from there.

Don't add `protocol` to `reads` here. A load balancer that only passes connections on writes no header, so you would read what the visitor wrote. Without it, `request.protocol` stays what your framework says, which is right when your app has the certificate.
