export type DeploymentEdition = 'demo_portal' | 'client_online' | 'client_offline';

export interface TenantProfile {
  tenantId: string;
  slug: string;
  displayName: string;
  edition: DeploymentEdition;
  /** SHA-256 hex digest of the tenant's independent access key (raw key is NEVER stored). */
  accessKeyHash: string;
  apiBaseUrl?: string;
  dbNamespace: string;
  encryptionSalt: string;
  createdAt: string;
  active: boolean;
}

export interface EncryptedBackupEnvelope {
  schemaVersion: '2.0.0';
  appId: string;
  tenantId: string;
  edition: DeploymentEdition;
  exportedAt: string;
  checksumSha256: string;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltBase64: string;
  ivBase64: string;
  ciphertextBase64: string;
}

export interface IsolationCheckItem {
  name: string;
  passed: boolean;
  detail: string;
}

export interface IsolationAuditReport {
  ok: boolean;
  appId: string;
  activeTenantId: string;
  edition: DeploymentEdition;
  storagePrefix: string;
  activeTenantKeyCount: number;
  foreignTenantKeyCount: number;
  crossTenantLeakageDetected: boolean;
  sessionTenantMatches: boolean;
  verifiedAt: string;
  checks: IsolationCheckItem[];
}

export interface ProvisionTenantInput {
  tenantId: string;
  displayName: string;
  edition: Exclude<DeploymentEdition, 'demo_portal'>;
  apiBaseUrl?: string;
  /** Optional custom access key; if omitted a cryptographically strong key is generated once. */
  accessKey?: string;
}

export interface ProvisionTenantResult {
  profile: TenantProfile;
  /** Raw access key returned ONLY ONCE at provisioning time. */
  rawAccessKey: string;
}
