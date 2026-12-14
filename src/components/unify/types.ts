import type { MachineSettings } from "@/lib/machine-settings";
import type { BatchDto, FileDto, JobDto, LabelDto } from "@/lib/serializers";

export type { BatchDto, FileDto, JobDto, LabelDto };

export interface BatchDetail {
  batch: BatchDto;
  files: FileDto[];
  labels: LabelDto[];
  job: JobDto | null;
  /** Impressão em massa: todas as impressões do lote, mais recentes primeiro. */
  jobs?: JobDto[];
  /** Impressão em massa: regras da máquina (da empresa). */
  machine?: MachineSettings;
}

export interface UploadItem {
  key: string;
  file: File;
  progress: number;
  status: "queued" | "uploading" | "error";
  error?: string;
}
