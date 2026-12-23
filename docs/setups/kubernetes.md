# Kubernetes

The ingress or gateway connects to your app from the cluster's pod network:

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "ingress",
      trust: ["10.0.0.0/16"], // your cluster's pod network
      reads: { forwardedFor: 1 },
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

Any pod can connect from that network, so the address is `WEAK`. A cluster can have more than one pod network, [as on GKE](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/multi-pod-cidr), and then all of them belong in `trust`. On Amazon EKS, pods [get their addresses from your VPC](https://docs.aws.amazon.com/eks/latest/userguide/managing-vpc-cni.html), so list the subnets that they run in.

If your app has to know [whether a visitor used `https`](../guides/http-or-https.md), send the ingress a made-up `X-Forwarded-Proto` and look at what arrives. When it is right anyway, add `protocol: "x-forwarded-proto"` to `reads`.

## Keep the visitor's address on the way in

By default, Kubernetes [replaces the visitor's address](https://kubernetes.io/docs/tasks/access-application-cluster/create-external-load-balancer/#preserving-the-client-source-ip) on the way to the ingress with that of a node, which is one of the machines in your cluster. The ingress then reports the node as the visitor. What helps depends on the load balancer in front of the cluster:

- If it passes connections on unchanged, set `externalTrafficPolicy: Local` on the ingress's Service.
- If it opens connections of its own, let it send the [PROXY protocol](proxy-protocol.md), and turn that on in the ingress as well.

Istio's guide [names the load balancers of each kind](https://istio.io/latest/docs/tasks/security/authorization/authz-ingress/). For a Network Load Balancer on AWS, [two more things](aws-load-balancer.md#network-load-balancer) have to be true. Cilium's own ingress [keeps the address with either policy](https://docs.cilium.io/en/stable/network/servicemesh/ingress/).

With `edge: true`, hopwalk refuses a private address from the ingress, so a node's private address ends in `REPORT_INVALID` and not in a wrong visitor. A public one still gets through, and so does every one if you write [`edge: { allowPrivate: true }`](../reference/settings.md#edge) for people in your own network. So open the app from a device whose address you know, and check that hopwalk gives you exactly this one. That two visitors get two different addresses proves nothing, since each can have come through another node.

## Several proxies in the cluster

If some requests pass a second proxy in the cluster, such as a gateway behind the ingress, or if you can't say how many they pass, add `repeats: true`:

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "cluster",
      trust: ["10.0.0.0/16"], // the network of the pods, without the nodes
      reads: { forwardedFor: 1 },
      repeats: true,
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

hopwalk then goes on from proxy to proxy until it finds an address outside this network, and that is the visitor's. The address is `WEAK`, as with one proxy.

Do this only after the [section above](#keep-the-visitors-address-on-the-way-in), and leave the nodes out of `trust`. While a node takes the visitor's place and its address is in `trust`, [a visitor can choose their own](../reference/settings.md#repeats).

On Amazon EKS, pods and nodes [share their subnets](https://docs.aws.amazon.com/eks/latest/userguide/cni-custom-network.html) unless you change that, so you can't leave the nodes out. Use `repeats` there only once the ingress sees the visitor's own address, and check that as described above.

## A proxy in front of the ingress

A CDN or an HTTP load balancer in front of the ingress goes second in the list. `edge: true` moves to it, except for `azureFrontDoor` and `cloudflare`, which have it built in. The ingress has to see the address of this proxy and not a node's, so the section above applies here too. It also has to add to `X-Forwarded-For` instead of replacing it:

| Ingress or gateway                                                                                                                            | What to set                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| [F5 NGINX Ingress Controller](https://docs.f5.com/nginx-ingress-controller/configuration/global-configuration/configmap-resource/)            | nothing                                                  |
| [NGINX Gateway Fabric](https://github.com/nginx/nginx-gateway-fabric/blob/main/internal/controller/nginx/config/servers.go)                   | nothing                                                  |
| [HAProxy Ingress](https://haproxy-ingress.github.io/docs/configuration/keys/#forwardfor)                                                      | `forwardfor: update`                                     |
| [Traefik](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)                                                        | `forwardedHeaders.trustedIPs`                            |
| [Envoy](https://www.envoyproxy.io/docs/envoy/latest/configuration/http/http_conn_man/headers#x-forwarded-for)                                 | `use_remote_address: true`                               |
| [Ingress NGINX](https://github.com/kubernetes/ingress-nginx/blob/main/docs/user-guide/nginx-configuration/configmap.md#use-forwarded-headers) | `use-forwarded-headers` and `compute-full-forwarded-for` |

An Envoy that you configure yourself needs its setting even when nothing stands in front of it. Without it, Envoy adds no address, and hopwalk reads what the visitor wrote. The same happens in HAProxy Ingress with `forwardfor: ignore` or `ifmissing`.

Ingress NGINX is retired and [gets no more security fixes](https://github.com/kubernetes/ingress-nginx/blob/main/README.md), so choose another one for a new cluster.

## OpenShift

OpenShift's router [adds to `X-Forwarded-For` and to the standard `Forwarded` header](https://github.com/openshift/router/blob/master/images/router/haproxy/conf/haproxy-config.template), so the settings above work as they are. If your app has to know whether a visitor used `https`, write `reads: { forwarded: 1 }` instead, and hopwalk takes both from [that one header](../reference/settings.md#the-standard-forwarded-header). `X-Forwarded-Proto` is no help there: the router adds its value after the one that a visitor sent, and hopwalk needs a single one.

Whoever runs the cluster can [change that for all routes](https://github.com/openshift/openshift-docs/blob/main/modules/nw-ingress-controller-configuration-parameters.adoc), and with `IfNone` or `Never` hopwalk would read what the visitor wrote. So set the annotation [`haproxy.router.openshift.io/set-forwarded-headers`](https://github.com/openshift/openshift-docs/blob/main/modules/nw-route-specific-annotations.adoc) on your route, which counts before the setting of the cluster. The value is `append`, or `replace` if nothing stands in front of the router.

These settings were tried with the router's lines in HAProxy, and not in an OpenShift cluster. So [send a made-up address](another-proxy.md#send-a-made-up-address) once.
