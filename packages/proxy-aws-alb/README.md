# @hopwalk/proxy-aws-alb

This package tells [hopwalk](https://github.com/Gamote/hopwalk#readme) how AWS's Application Load Balancer passes on the IP address of a visitor.

```sh
pnpm add hopwalk @hopwalk/proxy-aws-alb
```

```ts
import { Hopwalk, ipRanges } from "hopwalk";
import { awsAlb } from "@hopwalk/proxy-aws-alb";

const hopwalk = new Hopwalk({
  proxies: [
    awsAlb({
      // the load balancer's subnets
      trust: ipRanges(["10.10.1.0/24", "10.10.2.0/24"], {
        exclusive: "the security group lets only the load balancer in",
      }),
    }),
  ],
});
```

[The page on the AWS load balancer](https://github.com/Gamote/hopwalk/blob/main/docs/setups/aws-load-balancer.md) says what to check in AWS, and [Frameworks](https://github.com/Gamote/hopwalk/blob/main/docs/frameworks/README.md) shows how to connect these settings to your app.
