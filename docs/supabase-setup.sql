create table if not exists public.hospital_facilities (
  facility_id text primary key,
  name text not null,
  facility_type text not null check (
    facility_type in ('RSUP', 'RSUD', 'RS Swasta', 'Puskesmas', 'Klinik 24 Jam')
  ),
  address text not null,
  phone text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  emergency_beds_available integer not null default 0 check (emergency_beds_available >= 0),
  is_igd_24_hours boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.hospital_facilities enable row level security;
alter table public.hospital_facilities replica identity full;

drop policy if exists "Anon can read hospital facilities" on public.hospital_facilities;
create policy "Anon can read hospital facilities"
  on public.hospital_facilities
  for select
  to anon
  using (true);

grant select on public.hospital_facilities to anon;

insert into public.hospital_facilities (
  facility_id, name, facility_type, address, phone, latitude, longitude,
  emergency_beds_available, is_igd_24_hours
) values
  ('faskes-1', 'RS PKU Muhammadiyah Yogyakarta', 'RSUD', 'Jl. KH. Ahmad Dahlan No.20, Ngupasan, Gondomanan, Yogyakarta', '0274-512653', -7.8005, 110.3621, 8, true),
  ('faskes-2', 'RSUP Dr. Sardjito', 'RSUP', 'Jl. Kesehatan No.1, Sekip, Sinduadi, Mlati, Sleman', '0274-587333', -7.7686, 110.3736, 14, true),
  ('faskes-3', 'RS Panti Rapih', 'RS Swasta', 'Jl. Cik Di Tiro No.30, Terban, Gondokusuman, Yogyakarta', '0274-563333', -7.7774, 110.3762, 5, true),
  ('faskes-4', 'RSUD Kota Yogyakarta (Wirowasitan)', 'RSUD', 'Jl. Wirosaban No.1, Sorosutan, Umbulharjo, Yogyakarta', '0274-371195', -7.8258, 110.3805, 11, true),
  ('faskes-5', 'Puskesmas Gondomanan 24 Jam', 'Puskesmas', 'Jl. Mayor Suryotomo No.28, Gondomanan, Yogyakarta', '0274-512019', -7.7981, 110.3698, 2, true)
on conflict (facility_id) do update set
  name = excluded.name,
  facility_type = excluded.facility_type,
  address = excluded.address,
  phone = excluded.phone,
  latitude = excluded.latitude,
  longitude = excluded.longitude,
  emergency_beds_available = excluded.emergency_beds_available,
  is_igd_24_hours = excluded.is_igd_24_hours,
  updated_at = now();

alter publication supabase_realtime add table public.hospital_facilities;
