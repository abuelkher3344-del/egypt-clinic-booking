export type BookingMode = 'human' | 'vet';

export interface ServiceItem {
  id: string;
  name: string;
  description: string;
  durationMinutes: number;
  priceEgp: number;
  active: boolean;
}

export interface ProviderItem {
  id: string;
  name: string;
  specialty: string;
  room: string;
  feeOverrideEgp: number | null;
  active: boolean;
}

export interface ClinicConfig {
  facility: {
    clinicName: string;
    clinicSubtitle: string;
    mode: BookingMode;
    logoUrl: string;
    address: string;
    governorate: string;
    whatsappNumber: string;
    phoneDisplay: string;
    currency: 'EGP';
    currencySymbol: string;
    timezone: 'Africa/Cairo';
  };
  schedule: {
    slotStepMinutes: number;
    minAdvanceMinutes: number;
    workingDays: number[];
    openTime: string;
    closeTime: string;
    breakStart: string;
    breakEnd: string;
    allowConcurrentProviders: boolean;
  };
  human: {
    visitTypes: ServiceItem[];
    providers: ProviderItem[];
  };
  vet: {
    animalTypes: string[];
    services: ServiceItem[];
    providers: ProviderItem[];
  };
}

export type UserRole = 'admin' | 'staff' | 'patient';

export interface AuthUser {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: UserRole;
}

export type AppointmentStatus = 'confirmed' | 'completed' | 'cancelled';

export interface AppointmentPublic {
  id: string;
  referenceCode: string;
  mode: BookingMode;
  userId: string | null;
  providerId: string;
  providerName: string;
  specialtyOrCategory: string;
  serviceId: string;
  serviceName: string;
  animalType: string | null;
  petName: string | null;
  customerName: string;
  customerPhone: string;
  notes: string;
  appointmentDate: string;
  dayNameAr: string;
  startTime: string;
  endTime: string;
  startMinutes: number;
  endMinutes: number;
  durationMinutes: number;
  priceEgp: number;
  status: AppointmentStatus;
  whatsappUrl: string;
  createdAt: string;
  updatedAt: string;
}

export type SlotState = 'available' | 'booked' | 'past' | 'break' | 'closed' | 'insufficient_time';

export interface TimeSlotItem {
  time: string;
  labelAr: string;
  minutes: number;
  state: SlotState;
}

export interface AdminStats {
  cairoDate: string;
  totalActive: number;
  todayActive: number;
  cancelledCount: number;
  humanCount: number;
  vetCount: number;
  totalRevenueEgp: number;
  todayRevenueEgp: number;
}
