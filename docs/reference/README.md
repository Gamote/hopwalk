# API reference

The reference has three pages:

- [Settings](settings.md): every function and option that describes your proxies
- [Result](result.md): everything that hopwalk tells you about a request
- [Codes](codes.md): what the codes in a log or an error mean

Below are all functions by name, each with a link to the place that explains it. For a few of them, that is the guide in which you use them.

## Describe your proxies

| Function                                                                          | What it's for                                                   |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| [`new Hopwalk()`](settings.md#new-hopwalksettings)                                | Takes your settings, and works out the address for each request |
| [`proxy()`](settings.md#proxy)                                                    | Describes any proxy, such as nginx                              |
| [`awsAlb()`](settings.md#awsalb)                                                  | Describes an AWS Application Load Balancer                      |
| [`cloudflare()`](settings.md#cloudflare)                                          | Describes Cloudflare                                            |
| [`oneOf()`](settings.md#oneof)                                                    | Groups alternatives, such as two CDNs                           |
| [`defineProxy()`](../guides/write-a-proxy.md#read-the-address-with-your-own-code) | Describes a proxy with your own code                            |
| [`describeSettings()`](settings.md#describesettings)                              | Puts your settings into words                                   |

## Recognize a proxy

| Function                                                   | What it's for                                            |
| ---------------------------------------------------------- | -------------------------------------------------------- |
| [`ipRanges()`](settings.md#ipranges)                       | Recognizes a proxy by its addresses                      |
| [`specialRanges`](settings.md#specialranges)               | Has ready-made sets, such as the machine's own addresses |
| [`credential()`](settings.md#credential)                   | Recognizes a proxy by a secret or a certificate          |
| [`exclusiveConnection()`](settings.md#exclusiveconnection) | Says that only the proxy can connect to your app         |
| [`requestType()`](settings.md#credential)                  | Names your framework's request type for a `credential`   |

## Connect your framework

| Function                                                        | What it's for                                   |
| --------------------------------------------------------------- | ----------------------------------------------- |
| [`fastifyAdapter()`](../guides/frameworks.md#fastify)           | Fastify                                         |
| [`expressAdapter()`](../guides/frameworks.md#express)           | Express                                         |
| [`nodeInput()`](../guides/frameworks.md#nodes-own-server)       | Node's own server, and other frameworks on Node |
| [`awsLambdaInput()`](../guides/choose-your-setup.md#aws-lambda) | AWS Lambda                                      |
| [`createAdapter()`](../guides/frameworks.md#write-an-adapter)   | An adapter for another framework                |
| [`unreadableInput()`](../guides/frameworks.md#any-other-server) | A request that your own code can't read         |

## Read the result

| Function                                             | What it's for                                   |
| ---------------------------------------------------- | ----------------------------------------------- |
| [`resolve()`](settings.md#resolveinput)              | Returns the result for a request                |
| [`clientWith()`](result.md#clientwith)               | Returns the visitor, if every check passed      |
| [`at()`](result.md#atname)                           | Returns what happened at one proxy              |
| [`logFields()`](result.md#logfields)                 | Returns the result as plain values for a logger |
| [`explain()`](result.md#explain)                     | Returns the result as text for people           |
| [`parseIp()`](settings.md#what-counts-as-an-address) | Reads an address in your own code               |
