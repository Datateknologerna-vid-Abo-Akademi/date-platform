export const DEFAULT_B2_ENDPOINT: string;
export const DEFAULT_B2_REGION: string;

export interface B2Credentials {
  accessKeyId: string;
  secretAccessKey: string;
}

export function resolveB2Credentials(env?: Record<string, string | undefined>): B2Credentials;

export function readConfigDefaults(configPath?: string): {
  association?: string;
  endpoint?: string;
  region?: string;
  privateBucket?: string;
};

export interface ListedS3Object {
  key: string;
  lastModified: string | null;
  size: number | null;
}

export function parseS3ListObjectsXml(xml: string): {
  objects: ListedS3Object[];
  isTruncated: boolean;
  nextContinuationToken: string | null;
};

export function putB2Object(options: {
  endpoint?: string;
  region?: string;
  bucket: string;
  key: string;
  body: Buffer | Uint8Array | string;
  contentType: string;
  credentials: B2Credentials;
  metadata?: Record<string, string | number | boolean | null | undefined>;
}): Promise<{ bucket: string; key: string; etag: string | null }>;

export function getB2Object(options: {
  endpoint?: string;
  region?: string;
  bucket: string;
  key: string;
  credentials: B2Credentials;
}): Promise<{ buffer: Buffer; contentType: string | null; etag: string | null } | null>;

export function deleteB2Object(options: {
  endpoint?: string;
  region?: string;
  bucket: string;
  key: string;
  credentials: B2Credentials;
}): Promise<void>;

export function listB2Objects(options: {
  endpoint?: string;
  region?: string;
  bucket: string;
  prefix?: string;
  credentials: B2Credentials;
}): Promise<ListedS3Object[]>;
