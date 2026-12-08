import { FacilityType } from './spatial';

export interface HospitalFacilityRow {
  facility_id: string;
  name: string;
  facility_type: FacilityType;
  address: string;
  phone: string;
  latitude: number;
  longitude: number;
  emergency_beds_available: number;
  is_igd_24_hours: boolean;
  updated_at: string;
}

export interface Database {
  public: {
    Tables: {
      hospital_facilities: {
        Row: HospitalFacilityRow;
        Insert: Omit<HospitalFacilityRow, 'updated_at'> & { updated_at?: string };
        Update: Partial<HospitalFacilityRow>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
