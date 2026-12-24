export type BookingMode = 'human' | 'vet';

export type DeploymentEdition = 'demo_portal' | 'client_online' | 'client_offline';

export type ServiceCategory =
  | 'visit'
  | 'radiology'
  | 'lab'
  | 'procedure'
  | 'vet_checkup'
  | 'vet_vaccine'
  | 'vet_surgery'
  | 'vet_diagnostics'
  | 'vet_home_visit';

export interface ServiceItem {
  id: string;
  division: BookingMode;
  category: ServiceCategory;
  name: string;
  description: string;
  durationMinutes: number;
  priceEgp: number;
  active: boolean;
}

export interface DayScheduleWindow {
  open: string;
  close: string;
  off?: boolean;
}

export interface ProviderItem {
  id: string;
  division: BookingMode;
  name: string;
  title: string;
  specialty: string;
  subSpecialties: string[];
  room: string;
  degrees: string;
  yearsExperience: number;
  bio: string;
  feeEgp: number;
  followupFeeEgp: number;
  feeOverrideEgp: number | null;
  rating: number;
  reviewsCount: number;
  photoUrl: string;
  phone: string;
  weeklySchedule: Record<number, DayScheduleWindow>;
  acceptInstantBooking: boolean;
  active: boolean;
}

export interface ClinicConfig {
  schemaVersion: '2.0.0';
  facility: {
    clinicName: string;
    brandName: string;
    clinicSubtitle: string;
    mode: BookingMode;
    logoUrl: string;
    address: string;
    governorate: string;
    whatsappNumber: string;
    phoneDisplay: string;
    email: string;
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
    allowInstantBooking: boolean;
    defaultBookingType: BookingConfirmationMode;
  };
  human: {
    specialties: string[];
    visitTypes: ServiceItem[];
    providers: ProviderItem[];
  };
  vet: {
    animalTypes: string[];
    services: ServiceItem[];
    providers: ProviderItem[];
  };
}

export type UserRole =
  | 'super_admin'
  | 'page_supervisor'
  | 'clinic_admin'
  | 'doctor'
  | 'staff'
  | 'patient';

export interface AuthUser {
  id: string;
  tenantId: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: UserRole;
  providerId?: string | null;
  active?: boolean;
  createdAt?: string;
}

export type AppointmentStatus =
  | 'pending'
  | 'confirmed'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'no_show';

export type BookingConfirmationMode = 'instant' | 'pending_confirmation';

export interface AppointmentPublic {
  id: string;
  tenantId: string;
  referenceCode: string;
  receiptCode: string;
  mode: BookingMode;
  userId: string | null;
  providerId: string;
  providerName: string;
  providerRoom: string;
  specialtyOrCategory: string;
  serviceId: string;
  serviceCategory: ServiceCategory;
  serviceName: string;
  animalType: string | null;
  petName: string | null;
  petBreed: string | null;
  petAge: string | null;
  petWeightKg: number | null;
  isHomeVisit: boolean;
  customerName: string;
  customerPhone: string;
  customerWhatsapp: string;
  customerEmail: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  customerAddress: string;
  patientAge: string;
  patientGender: string;
  notes: string;
  appointmentDate: string;
  dayNameAr: string;
  startTime: string;
  startTimeHms: string;
  endTime: string;
  endTimeHms: string;
  startMinutes: number;
  endMinutes: number;
  startSeconds: number;
  endSeconds: number;
  exactLockKey: string;
  bookingType: BookingConfirmationMode;
  durationMinutes: number;
  priceEgp: number;
  status: AppointmentStatus;
  whatsappUrl: string;
  createdAt: string;
  updatedAt: string;
}

export type SlotState =
  | 'available'
  | 'booked'
  | 'locked'
  | 'holiday'
  | 'past'
  | 'break'
  | 'closed'
  | 'insufficient_time';

export interface TimeSlotItem {
  time: string;
  timeHms: string;
  labelAr: string;
  minutes: number;
  seconds: number;
  state: SlotState;
  reason?: string;
}

export type BlockedPeriodKind = 'holiday' | 'blocked_slot' | 'exceptional_hours';

export interface BlockedPeriod {
  id: string;
  tenantId: string;
  scope: 'facility' | 'provider';
  providerId: string | null;
  kind: BlockedPeriodKind;
  dateFrom: string;
  dateTo: string;
  startTimeHms: string | null;
  endTimeHms: string | null;
  reason: string;
  createdBy: string | null;
  createdAt: string;
}

export type WaitlistStatus = 'waiting' | 'contacted' | 'converted' | 'cancelled';

export interface WaitlistEntry {
  id: string;
  tenantId: string;
  mode: BookingMode;
  providerId: string;
  serviceId: string;
  desiredDate: string;
  customerName: string;
  customerPhone: string;
  whatsapp: string;
  notes: string;
  animalType: string | null;
  petName: string | null;
  status: WaitlistStatus;
  createdAt: string;
}

export type StaffDutyStatus = 'active' | 'on_leave' | 'off_shift' | 'suspended';

export interface StaffMember {
  id: string;
  tenantId: string;
  fullName: string;
  jobTitle: string;
  department: string;
  shift: 'morning' | 'evening' | 'night' | 'rotating';
  shiftHours: string;
  permissions: string[];
  dutyStatus: StaffDutyStatus;
  phone: string;
  email: string;
  hireDate: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type ClinicalRecordType =
  | 'medical_record'
  | 'prescription'
  | 'followup'
  | 'pet_record'
  | 'vaccination';

export interface ClinicalRecordItem {
  id: string;
  tenantId: string;
  recordType: ClinicalRecordType;
  patientName: string;
  phone: string;
  providerId: string;
  providerName: string;
  appointmentId: string | null;
  payload: Record<string, unknown>;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AuditSeverity = 'info' | 'warning' | 'security';

export interface AuditLogEntry {
  id: string;
  tenantId: string;
  actorId: string | null;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  severity: AuditSeverity;
  ipAddress: string;
  createdAt: string;
}

export interface AdminStats {
  tenantId: string;
  cairoDate: string;
  totalActive: number;
  todayActive: number;
  pendingCount: number;
  cancelledCount: number;
  humanCount: number;
  vetCount: number;
  staffCount: number;
  waitlistCount: number;
  totalRevenueEgp: number;
  todayRevenueEgp: number;
}

export type AppRoute =
  | 'book'
  | 'schedule-weekly'
  | 'schedule-monthly'
  | 'schedule-locks'
  | 'waitlist'
  | 'my-bookings'
  | 'human-specialties'
  | 'human-doctors'
  | 'human-radiology'
  | 'human-lab'
  | 'human-procedures'
  | 'human-records'
  | 'human-prescriptions'
  | 'human-followups'
  | 'vet-categories'
  | 'vet-doctors'
  | 'vet-vaccines'
  | 'vet-surgery'
  | 'vet-diagnostics'
  | 'vet-home-visits'
  | 'vet-pets'
  | 'admin-overview'
  | 'admin-doctors'
  | 'admin-staff'
  | 'admin-accounts'
  | 'admin-audit'
  | 'admin-isolation';

export interface BookingPrefill {
  mode?: BookingMode;
  providerId?: string;
  serviceId?: string;
  animalType?: string;
  isHomeVisit?: boolean;
  desiredDate?: string;
  customerName?: string;
  customerPhone?: string;
}

export const ROLE_LABELS_AR: Record<UserRole, string> = {
  super_admin: 'مشرف التطبيق',
  page_supervisor: 'مشرف الصفحة والمحتوى',
  clinic_admin: 'مدير المركز / الإدارة',
  doctor: 'طبيب / طبيب بيطري',
  staff: 'موظف / استقبال / تمريض',
  patient: 'مراجع / صاحب حيوان',
};

export const STATUS_LABELS_AR: Record<AppointmentStatus, string> = {
  pending: 'بانتظار التأكيد',
  confirmed: 'مؤكد ومقفل',
  in_progress: 'جاري الكشف',
  completed: 'مكتمل',
  cancelled: 'ملغي',
  no_show: 'لم يحضر',
};
