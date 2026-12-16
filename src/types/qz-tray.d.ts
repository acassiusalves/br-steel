// Declaracao ambiente minima para o pacote `qz-tray` (que nao traz tipos).
// Cobre apenas a superficie usada em src/lib/print/qz-print.ts (impressao termica de ZPL e PDF).
declare module "qz-tray" {
  export interface QzConfig {
    getPrinter?(): string;
  }

  export interface QzRawData {
    type: "raw";
    format?: "command" | "plain" | "base64" | "hex" | "image" | "pdf";
    flavor?: "plain" | "base64" | "hex" | "file";
    data: string;
  }

  export interface QzPdfData {
    type: 'pixel';
    format: 'pdf';
    flavor: 'base64';
    data: string;
  }

  export interface Qz {
    websocket: {
      isActive(): boolean;
      connect(options?: {
        retries?: number;
        delay?: number;
        host?: string | string[];
        usingSecure?: boolean;
      }): Promise<void>;
      disconnect(): Promise<void>;
    };
    printers: {
      find(query?: string): Promise<string[] | string>;
      getDefault(): Promise<string>;
    };
    configs: {
      create(printer: string, options?: Record<string, unknown>): QzConfig;
    };
    print(config: QzConfig, data: Array<QzRawData | QzPdfData | string>): Promise<void>;
    security: {
      setCertificatePromise(
        resolver: (resolve: (cert: string) => void, reject: (err: unknown) => void) => void,
      ): void;
      setSignaturePromise(
        resolver: (toSign: string) => (resolve: (signature: string) => void, reject: (err: unknown) => void) => void,
      ): void;
      setSignatureAlgorithm(algorithm: string): void;
    };
  }

  const qz: Qz;
  export default qz;
}
