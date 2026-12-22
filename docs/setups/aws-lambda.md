# AWS Lambda

```sh
pnpm add hopwalk @hopwalk/adapter-aws-lambda
```

AWS puts the visitor's address in the event, so the settings can stay empty:

```ts
import { Assurance, Hopwalk } from "hopwalk";
import { type AwsLambdaEventLike, awsLambdaInput } from "@hopwalk/adapter-aws-lambda";

const hopwalk = new Hopwalk({ minimumAssurance: Assurance.WEAK });

export async function handler(event: AwsLambdaEventLike) {
  const { visitor } = hopwalk.resolve(awsLambdaInput(event));
  return { statusCode: 200, body: visitor?.ip ?? "unknown" };
}
```

This works for function URLs and for API Gateway. The address is `WEAK`, because hopwalk can't see who else may call your function. If only the function URL may, say so. The address is then `STRONG`, and the settings need no `minimumAssurance`:

```ts
import { Hopwalk } from "hopwalk";
import { type AwsLambdaEventLike, awsLambdaInput } from "@hopwalk/adapter-aws-lambda";

const hopwalk = new Hopwalk();

export function resolveEvent(event: AwsLambdaEventLike) {
  const input = awsLambdaInput(event, { treatAsStrong: "only the function URL may invoke it" });
  return hopwalk.resolve(input);
}
```

With [Cloudflare](cloudflare.md) or [CloudFront](cloudfront.md) in front, add it to `proxies` as its page shows. Where that page says `STRONG`, give `awsLambdaInput` a `treatAsStrong` as well, or the address stays `WEAK`. When Cloudflare stands in front of an edge-optimized REST API, you can see the anomaly `CLOUDFLARE_HEADERS_DISAGREE` although the address is right.

## A load balancer that calls your function

```sh
pnpm add @hopwalk/proxy-aws-alb
```

The event of an Application Load Balancer doesn't name the visitor's address separately, so you add the load balancer to the settings. The address is `WEAK` here too, until you give `awsLambdaInput` a `treatAsStrong` as above:

```ts
import { Assurance, exclusiveConnection, Hopwalk } from "hopwalk";
import { awsAlb } from "@hopwalk/proxy-aws-alb";

const hopwalk = new Hopwalk({
  proxies: [
    awsAlb({ trust: exclusiveConnection("only the load balancer may invoke the function") }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

If your function has both a function URL and a load balancer, use separate settings for each. With the load balancer's settings, a visitor who calls the function URL could make up an address. Choose by the event:

```ts
import { Assurance, exclusiveConnection, Hopwalk } from "hopwalk";
import { type AwsLambdaEventLike, awsLambdaInput } from "@hopwalk/adapter-aws-lambda";
import { awsAlb } from "@hopwalk/proxy-aws-alb";

const direct = new Hopwalk({ minimumAssurance: Assurance.WEAK });
const behindLoadBalancer = new Hopwalk({
  proxies: [awsAlb({ trust: exclusiveConnection("used only for events of the load balancer") })],
  minimumAssurance: Assurance.WEAK,
});

export function resolveEvent(event: AwsLambdaEventLike) {
  const hopwalk = "elb" in event.requestContext ? behindLoadBalancer : direct;
  return hopwalk.resolve(awsLambdaInput(event));
}
```

## With the Lambda Web Adapter

The [Lambda Web Adapter](https://aws.github.io/aws-lambda-web-adapter/) runs a web app on Lambda as it is, by calling it over HTTP inside the function. Your app then sees no event, but the adapter [sends the part with the visitor's address](https://aws.github.io/aws-lambda-web-adapter/features/request-context.html) as JSON in the header `X-Amzn-Request-Context`. Read it with your own code:

```ts
import { Assurance, defineProxy, Hopwalk, specialRanges } from "hopwalk";

export const hopwalk = new Hopwalk({
  proxies: [
    defineProxy({
      name: "lambda-web-adapter",
      trust: specialRanges.loopback,
      reads: { headers: ["x-amzn-request-context"] },
      read: (at) => {
        const context = JSON.parse(at.value("x-amzn-request-context") ?? "{}");
        return at.report(context.http?.sourceIp ?? context.identity?.sourceIp);
      },
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

A function URL and an HTTP API have the address [in `http`](https://docs.aws.amazon.com/lambda/latest/dg/urls-invocation.html#urls-payloads), a REST API has it in `identity`. The adapter [writes the header anew](https://github.com/aws/aws-lambda-web-adapter/blob/main/src/lib.rs) on every request, so a visitor can't send their own. The address is `WEAK`, as on Lambda without the adapter.

The event of a load balancer has no such field, and you get no address. Use [`awsAlb`](#a-load-balancer-that-calls-your-function) with `trust: specialRanges.loopback` there.
