import type { IncomingMessage } from "node:http";
import type { HopwalkInput } from "hopwalk";
import { assertType, test } from "vitest";
import { awsLambdaInput } from "./index.js";

/** Header maps as the published types of Lambda events declare them. */
interface EventHeaders {
  [name: string]: string | undefined;
}
interface EventMultiValueHeaders {
  [name: string]: string[] | undefined;
}

declare const functionUrlEvent: {
  version: string;
  headers: EventHeaders;
  requestContext: { http: { method: string; sourceIp: string } };
};
declare const restApiEvent: {
  headers: EventHeaders;
  multiValueHeaders: EventMultiValueHeaders;
  requestContext: { httpMethod: string; identity: { sourceIp: string; user: string | null } };
};
declare const authorizerEvent: {
  headers: EventHeaders | null;
  multiValueHeaders: EventMultiValueHeaders | null;
  requestContext: { identity: { sourceIp: string } };
};
declare const loadBalancerEvent: {
  headers?: EventHeaders | undefined;
  multiValueHeaders?: EventMultiValueHeaders | undefined;
  requestContext: { elb: { targetGroupArn: string } };
};
declare const queueEvent: { Records: { body: string }[] };
declare const nodeRequest: IncomingMessage;

test("awsLambdaInput takes the events that carry a request and gives an input", () => {
  assertType<HopwalkInput>(awsLambdaInput(functionUrlEvent));
  awsLambdaInput(restApiEvent);
  awsLambdaInput(authorizerEvent);
  awsLambdaInput(loadBalancerEvent);
  awsLambdaInput(functionUrlEvent, { treatAsStrong: "only the function URL may invoke it" });
  // @ts-expect-error a queue's event carries no request
  awsLambdaInput(queueEvent);
  // @ts-expect-error the event, not its requestContext
  awsLambdaInput(functionUrlEvent.requestContext);
  // @ts-expect-error a Node request is not an event: nodeInput reads it
  awsLambdaInput(nodeRequest);
  // @ts-expect-error the reason is empty
  awsLambdaInput(functionUrlEvent, { treatAsStrong: "" });
  // @ts-expect-error a reason, not true
  awsLambdaInput(functionUrlEvent, { treatAsStrong: true });
});
