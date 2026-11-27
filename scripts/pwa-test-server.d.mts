export interface DistTestServer {
  readonly url: string;
  setSwVersion(version: number): void;
  getSwFetchCount(): number;
  close(): Promise<void>;
}

export function startDistServer(): Promise<DistTestServer>;
