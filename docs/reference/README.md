# API reference

The reference has three pages:

- [Settings](settings.md): every function and option that describes your proxies
- [Result](result.md): everything that hopwalk tells you about a request
- [Codes](codes.md): what the codes in a log or an error mean

Below is everything by name, each with a link to the place that explains it. For a few of them, that is the guide in which you use them.

## What most apps need

| Function                                                                                                                                                                           | What it's for                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| [`new Hopwalk()`](settings.md#new-hopwalksettings)                                                                                                                                 | Takes your settings, and works out the address for each request |
| [`proxy()`](settings.md#proxy)                                                                                                                                                     | Describes any proxy, such as nginx                              |
| [`fastifyAdapter()`](../frameworks/fastify.md), [`expressAdapter()`](../frameworks/express.md), [`honoAdapter()`](../frameworks/hono.md) or [`koaAdapter()`](../frameworks/koa.md) | Connects hopwalk to your framework                              |
| [`visitor`](result.md#visitor)                                                                                                                                                     | Is the visitor, if every check passed                           |
| [`Assurance`](settings.md#minimumassurance)                                                                                                                                        | Holds the two strengths that you can ask for                    |
| [`resolve()`](settings.md#resolveinput)                                                                                                                                            | Returns everything about a request                              |
| [`clientWith()`](result.md#clientwith)                                                                                                                                             | Returns the visitor for a strength that you choose on the spot  |

## What some setups need

| Function                                                                            | When you need it                                                         |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| [`awsAlb()`](settings.md#awsalb)                                                    | Your app runs behind an AWS Application Load Balancer                    |
| [`azureFrontDoor()`](settings.md#azurefrontdoor)                                    | Your app runs behind Azure Front Door                                    |
| [`cloudflare()`](settings.md#cloudflare)                                            | Your app runs behind Cloudflare                                          |
| [`replaceableRanges()`](settings.md#replaceableranges)                              | Your app fetches a CDN's list of addresses while it runs                 |
| [`specialRanges`](settings.md#specialranges)                                        | The proxy runs on the same machine, or anywhere in your private network  |
| [`ipRanges()`](settings.md#ipranges)                                                | Only the proxy can use its addresses, or several lists share some        |
| [`exclusiveConnection()`](settings.md#exclusiveconnection)                          | Your app listens on a Unix socket, or a platform such as Lambda calls it |
| [`secretHeader()`](settings.md#secretheader)                                        | The proxy proves who it is with a secret in a header                     |
| [`credential()`](settings.md#credential)                                            | The proxy proves who it is with a certificate or a signature             |
| [`requestType()`](settings.md#credential)                                           | A `credential` looks at your framework's request                         |
| [`oneOf()`](settings.md#oneof)                                                      | Each request comes through one of two CDNs, or on one of two ways        |
| [`nodeInput()`](../frameworks/node.md)                                              | You use Node's own server, or another framework on Node                  |
| [`awsLambdaInput()`](../setups/aws-lambda.md)                                       | Your app runs on AWS Lambda                                              |
| [`rateLimitKey()`](result.md#ratelimitkey)                                          | You limit how many requests one visitor can send                         |
| [`allowOnly()`](../guides/allow-or-block-addresses.md#let-only-some-addresses-in)   | Only some addresses may open your app, or a part of it                   |
| [`allowAllExcept()`](../guides/allow-or-block-addresses.md#keep-some-addresses-out) | Some addresses may not open your app                                     |
| [`ipNetwork()`](../guides/log-addresses.md)                                         | Your log should hold only a part of each address                         |
| [`protocol`](result.md#protocol)                                                    | Your app has to know whether a visitor used `http` or `https`            |
| [`host`](result.md#host)                                                            | Your app has several names, and a visitor asked for one of them          |
| [`headersForNextService()`](result.md#headersfornextservice)                        | Your app calls another service of yours, or passes requests on to it     |
| [`defineProxy()`](../guides/write-a-proxy.md#read-the-address-with-your-own-code)   | Only your own code can read the address that a proxy sends               |
| [`createAdapter()`](../frameworks/another-framework.md#write-an-adapter)            | You write an adapter for another framework                               |
| [`unreadableInput()`](../frameworks/another-framework.md)                           | Your own adapter gets a request that it can't read                       |

## What helps you look closer

| Function                                             | What it's for                                   |
| ---------------------------------------------------- | ----------------------------------------------- |
| [`describeSettings()`](settings.md#describesettings) | Puts your settings into words                   |
| [`explain()`](result.md#explain)                     | Returns the result as text for people           |
| [`logFields()`](result.md#logfields)                 | Returns the result as plain values for a logger |
| [`at()`](result.md#atname)                           | Returns what happened at one proxy              |
| [`parseIp()`](settings.md#what-counts-as-an-address) | Reads an address in your own code               |
