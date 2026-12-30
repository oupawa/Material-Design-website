declare module 'cloudflare:workers' {
  export interface CfWebSocket extends WebSocket {
    accept?(): void;
    serializeAttachment?(attachment: unknown): void;
    deserializeAttachment?<T = unknown>(): T | null;
  }

  export interface DurableObjectStorage {
    readonly kv: {
      get<T = unknown>(key: string): T | undefined;
      put<T = unknown>(key: string, value: T): void;
    };
    get<T = unknown>(key: string): Promise<T | undefined>;
    put<T = unknown>(key: string, value: T): Promise<void>;
    delete(key: string): Promise<boolean>;
    deleteAll(): Promise<void>;
    setAlarm(scheduledTime: number | Date): Promise<void>;
    deleteAlarm(): Promise<void>;
    getAlarm(): Promise<number | null>;
  }

  export interface DurableObjectState {
    readonly id: { toString(): string; name?: string };
    readonly storage: DurableObjectStorage;
    blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
    acceptWebSocket(ws: WebSocket, tags?: string[]): void;
    getWebSockets(tag?: string): CfWebSocket[];
    setWebSocketAutoResponse?(pair: unknown): void;
  }

  export interface DurableObjectStub {
    fetch(input: Request | string, init?: RequestInit): Promise<Response>;
  }

  export interface DurableObjectNamespace {
    idFromName(name: string): { toString(): string; name?: string };
    get(id: { toString(): string; name?: string }): DurableObjectStub;
  }

  export class DurableObject<TEnv = Record<string, unknown>> {
    protected readonly ctx: DurableObjectState;
    protected readonly env: TEnv;
    constructor(ctx: DurableObjectState, env: TEnv);
    fetch?(request: Request): Response | Promise<Response>;
    alarm?(): void | Promise<void>;
    webSocketMessage?(ws: CfWebSocket, message: string | ArrayBuffer): void | Promise<void>;
    webSocketClose?(ws: CfWebSocket, code: number, reason: string, wasClean: boolean): void | Promise<void>;
    webSocketError?(ws: CfWebSocket, error: unknown): void | Promise<void>;
  }
}

declare class WebSocketPair {
  0: WebSocket;
  1: WebSocket;
  constructor();
}

declare class FixedLengthStream {
  constructor(length: number);
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
}
