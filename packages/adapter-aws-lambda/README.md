# @hopwalk/adapter-aws-lambda

This package reads an AWS Lambda event for [hopwalk](https://github.com/Gamote/hopwalk#readme), which finds the real IP address of a visitor. It works with function URLs, API Gateway and Application Load Balancers.

```sh
pnpm add hopwalk @hopwalk/adapter-aws-lambda
```

```ts
import { Assurance, Hopwalk } from "hopwalk";
import { type AwsLambdaEventLike, awsLambdaInput } from "@hopwalk/adapter-aws-lambda";

const hopwalk = new Hopwalk();

export async function handler(event: AwsLambdaEventLike) {
  const visitor = hopwalk
    .resolve(awsLambdaInput(event))
    .clientWith({ minimumAssurance: Assurance.WEAK });
  return { statusCode: 200, body: visitor?.ip ?? "unknown" };
}
```

This is all you need for a function URL or API Gateway. A function behind a load balancer, or behind a CDN, needs a few more settings, which are in [Choose your setup](https://github.com/Gamote/hopwalk/blob/main/docs/guides/choose-your-setup.md#aws-lambda).
