import { describe, expect, it } from "vitest";
import { ANOMALY_CAP, AnomalyClass, AnomalyCode, AnomalySink } from "./anomalies.js";

describe("anomalies", () => {
  const cdn = { proxy: "cdn" };

  it("are deduplicated by code and concern", () => {
    const sink = new AnomalySink();
    sink.add(AnomalyCode.DUPLICATE_HEADER, AnomalyClass.SUSPICIOUS, { header: "a" });
    sink.add(AnomalyCode.DUPLICATE_HEADER, AnomalyClass.SUSPICIOUS, { header: "a" });
    sink.add(AnomalyCode.DUPLICATE_HEADER, AnomalyClass.SUSPICIOUS, { header: "b" });
    sink.add(AnomalyCode.DUPLICATE_HEADER, AnomalyClass.SUSPICIOUS, { proxy: "a" });
    sink.add("checks-overridden", AnomalyClass.INTEGRITY, cdn);
    sink.add("checks-overridden", AnomalyClass.INTEGRITY, cdn);
    expect(sink.all()).toHaveLength(4);
    sink.add(AnomalyCode.REPORT_MISSING, AnomalyClass.INTEGRITY, cdn);
    sink.add(AnomalyCode.REPORT_MISSING, AnomalyClass.INTEGRITY, { proxy: "lb" });
    expect(sink.all()).toHaveLength(6);
  });

  it("cap suspicious and info at 16 together, info dropped first, integrity never", () => {
    const sink = new AnomalySink();
    for (let i = 0; i < 10; i++) sink.add(`info-${i}`, AnomalyClass.INFO, cdn);
    for (let i = 0; i < 10; i++) sink.add(`suspicious-${i}`, AnomalyClass.SUSPICIOUS, cdn);
    for (let i = 0; i < 20; i++) sink.add(`integrity-${i}`, AnomalyClass.INTEGRITY, cdn);
    const { anomalies, dropped } = sink.capped();
    expect(ANOMALY_CAP).toBe(16);
    expect(dropped).toBe(4);
    expect(anomalies.filter((anomaly) => anomaly.class === AnomalyClass.INTEGRITY)).toHaveLength(
      20,
    );
    expect(anomalies.filter((anomaly) => anomaly.class === AnomalyClass.SUSPICIOUS)).toHaveLength(
      10,
    );
    expect(
      anomalies
        .filter((anomaly) => anomaly.class === AnomalyClass.INFO)
        .map((anomaly) => anomaly.code),
    ).toEqual(["info-0", "info-1", "info-2", "info-3", "info-4", "info-5"]);
    expect(sink.all()).toHaveLength(40);
  });

  it("drop suspicious ones once no info is left", () => {
    const sink = new AnomalySink();
    for (let i = 0; i < 20; i++) sink.add(`suspicious-${i}`, AnomalyClass.SUSPICIOUS, cdn);
    sink.add("info-0", AnomalyClass.INFO, cdn);
    const { anomalies, dropped } = sink.capped();
    expect(dropped).toBe(5);
    expect(anomalies).toHaveLength(16);
    expect(anomalies.some((anomaly) => anomaly.class === AnomalyClass.INFO)).toBe(false);
  });

  it("drop info first even when it was raised first", () => {
    const sink = new AnomalySink();
    sink.add("info-0", AnomalyClass.INFO, cdn);
    for (let i = 0; i < 16; i++) sink.add(`suspicious-${i}`, AnomalyClass.SUSPICIOUS, cdn);
    const { anomalies, dropped } = sink.capped();
    expect(dropped).toBe(1);
    expect(anomalies.some((anomaly) => anomaly.class === AnomalyClass.INFO)).toBe(false);
  });

  it("keep everything under the cap", () => {
    const sink = new AnomalySink();
    sink.add("a", AnomalyClass.INFO, cdn);
    expect(sink.capped()).toEqual({ anomalies: sink.all(), dropped: 0 });
  });
});
