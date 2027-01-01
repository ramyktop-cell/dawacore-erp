import axios from 'axios';

export interface LicenseStatus {
  isActivated: boolean;
  hwid: string;
  clientName?: string;
  licenseType?: 'LIFETIME' | 'ANNUAL' | 'TRIAL';
  expiresAt?: string;
  issuedAt?: string;
  error?: string;
}

let checking: Promise<LicenseStatus> | undefined;

export const licensingApi = {
  getStatus: (): Promise<LicenseStatus> =>
    checking ??= axios.get<LicenseStatus>('/api/licensing/status')
      .then(res => res.data)
      .finally(() => { checking = undefined; }),

  activate: (licenseKey: string): Promise<LicenseStatus> =>
    axios.post('/api/licensing/activate', { licenseKey }).then((res) => res.data),
};
