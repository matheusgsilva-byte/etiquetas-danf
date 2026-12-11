import type { BatchDto, FileDto, JobDto, LabelDto } from "@/lib/serializers";

export type { BatchDto, FileDto, JobDto, LabelDto };

export interface BatchDetail {
  batch: BatchDto;
  files: FileDto[];
  labels: LabelDto[];
  job: JobDto | null;
  /** Impressão em massa: todas as impressões do lote, mais recentes primeiro. */
  jobs?: JobDto[];
}

export interface UploadItem {
  key: string;
  file: File;
  progress: number;
  status: "queued" | "uploading" | "error";
  error?: string;
}
