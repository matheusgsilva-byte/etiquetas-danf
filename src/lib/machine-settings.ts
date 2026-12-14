/** Regras da máquina de embalar (iguais para todos da empresa). */
export interface MachineSettings {
  threshold: number;
  countBy: "VARIATION" | "PRODUCT";
  hasPin: boolean;
}

export function machineSettings(org: { massThreshold: number; massCountBy: string; massPinHash: string | null }): MachineSettings {
  return {
    threshold: org.massThreshold,
    countBy: org.massCountBy === "PRODUCT" ? "PRODUCT" : "VARIATION",
    hasPin: !!org.massPinHash,
  };
}
