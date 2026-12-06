import { describe, expect, it } from "vitest";
import { djenWindow, isDue, mergeConfidentiality } from "./monitoring.core";
import { loadMonitoringConfig } from "./monitoring.config";

const MIN = 60_000;
const at = (s: string) => new Date(s);

describe("isDue", () => {
  it("vence quando nunca rodou", () => expect(isDue(null, at("2026-12-01T10:00:00Z"), 15 * MIN)).toBe(true));
  it("não vence antes do intervalo", () => expect(isDue(at("2026-12-01T09:50:00Z"), at("2026-12-01T10:00:00Z"), 15 * MIN)).toBe(false));
  it("vence exatamente no intervalo", () => expect(isDue(at("2026-12-01T09:45:00Z"), at("2026-12-01T10:00:00Z"), 15 * MIN)).toBe(true));
  it("sistema ficou dias desligado: vence na primeira conferência", () => expect(isDue(at("2026-11-25T10:00:00Z"), at("2026-12-01T10:00:00Z"), 15 * MIN)).toBe(true));
});

describe("djenWindow", () => {
  const o = { overlapDays: 2, baselineDays: 7 };
  it("sem varredura anterior é a linha de base dos últimos 7 dias", () => {
    expect(djenWindow(null, at("2026-12-01T10:00:00Z"), o)).toEqual({ start: "2026-11-25", end: "2026-12-01", baseline: true });
  });
  it("depois, parte da última varredura completa menos a sobreposição", () => {
    expect(djenWindow(at("2026-12-01T09:45:00Z"), at("2026-12-01T10:00:00Z"), o)).toEqual({ start: "2026-11-29", end: "2026-12-01", baseline: false });
  });
  it("depois de dias desligado, a janela cresce e cobre o período inteiro", () => {
    expect(djenWindow(at("2026-11-20T08:00:00Z"), at("2026-12-01T10:00:00Z"), o)).toEqual({ start: "2026-11-18", end: "2026-12-01", baseline: false });
  });
  it("relógio do banco à frente do local nunca gera início depois de hoje", () => {
    expect(djenWindow(at("2026-12-02T09:00:00Z"), at("2026-12-01T10:00:00Z"), { overlapDays: 0, baselineDays: 7 }).start).toBe("2026-12-01");
  });
});

describe("mergeConfidentiality", () => {
  it("não rebaixa RESTRICTED quando a consulta não foi conclusiva", () => expect(mergeConfidentiality("RESTRICTED", "UNKNOWN")).toBe("RESTRICTED"));
  it("resultado conclusivo substitui o anterior", () => expect(mergeConfidentiality("UNKNOWN", "PUBLIC")).toBe("PUBLIC"));
  it("pode mudar de público para restrito", () => expect(mergeConfidentiality("PUBLIC", "RESTRICTED")).toBe("RESTRICTED"));
});

describe("loadMonitoringConfig", () => {
  const ready = { PROCESS_MONITORING_ENABLED: "true", PRAZOS_AUTOMATION_ENABLED: "true", PRAZOS_ENABLED: "true", PRAZOS_LINKS_ENABLED: "true", LEGAL_LAB_ENABLED: "true", DATAJUD_API_KEY: "k" };
  it("desligado por padrão", () => expect(loadMonitoringConfig({}).enabled).toBe(false));
  it("exige todos os pré-requisitos", () => {
    expect(loadMonitoringConfig(ready).enabled).toBe(true);
    expect(loadMonitoringConfig({ ...ready, PRAZOS_AUTOMATION_ENABLED: "false" }).enabled).toBe(false);
    expect(loadMonitoringConfig({ ...ready, DATAJUD_API_KEY: " " }).enabled).toBe(false);
  });
  it("ativação automática só com o literal true; por padrão o titular é quem liga", () => {
    expect(loadMonitoringConfig(ready).autoEnable).toBe(false);
    expect(loadMonitoringConfig({ ...ready, PROCESS_MONITORING_AUTO_ENABLE: "1" }).autoEnable).toBe(false);
    expect(loadMonitoringConfig({ ...ready, PROCESS_MONITORING_AUTO_ENABLE: "true" }).autoEnable).toBe(true);
  });
  it("padrões: DJEN a cada 15 min e DataJud a cada 6 h", () => {
    const c = loadMonitoringConfig(ready);
    expect(c.djenIntervalMs).toBe(15 * MIN);
    expect(c.datajudIntervalMs).toBe(6 * 60 * MIN);
  });
  it("intervalos configuráveis, com piso e teto", () => {
    expect(loadMonitoringConfig({ ...ready, MONITOR_DJEN_INTERVAL_MIN: "5", MONITOR_DATAJUD_INTERVAL_MIN: "120" }).djenIntervalMs).toBe(5 * MIN);
    expect(loadMonitoringConfig({ ...ready, MONITOR_DJEN_INTERVAL_MIN: "0" }).djenIntervalMs).toBe(MIN);
    expect(loadMonitoringConfig({ ...ready, MONITOR_DJEN_INTERVAL_MIN: "abc" }).djenIntervalMs).toBe(15 * MIN);
  });
});
