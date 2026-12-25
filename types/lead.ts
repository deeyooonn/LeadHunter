// TypeScript types for the Lead data model

export type WebsiteStatus = 'NO_WEBSITE' | 'FB_ONLY' | 'CUSTOM_WEBSITE' | 'DEAD_LINK';

export interface Lead {
  website_audit?: import('../lib/website-audit').WebsiteAudit | null;
  id: string;
  place_id: string;
  business_name: string;
  address: string;
  location_name: string | null;
  business_category: string | null;
  phone: string | null;
  google_maps_url: string | null;
  website_url: string | null;
  email: string | null;
  email_validation_status: 'valid' | 'invalid' | 'unverified';
  email_validation_reason: string | null;
  email_validated_at: string | null;
  facebook_url: string | null;
  instagram_url: string | null;
  website_status: WebsiteStatus;
  outreached: boolean;
  created_at: string;
}

export type LeadInsert = Omit<Lead, 'id' | 'created_at'>;

export interface DiscoverRequest {
  state?: string;
  searchQuery?: string;
  province?: string;
  city?: string;
  businessType?: string;
}

export interface DiscoverResponse {
  leads: Lead[];
  error?: string;
  warning?: string;
}

export interface EnrichRequest {
  lead_id: string;
  website_url: string;
}

export interface EnrichResponse {
  phone?: string | null;
  pages_scanned?: number;
  website_audit?: import('../lib/website-audit').WebsiteAudit;
  warning?: string;
  email: string | null;
  email_validation_status: 'valid' | 'invalid' | 'unverified';
  email_validation_reason: string | null;
  facebook_url: string | null;
  instagram_url: string | null;
  website_status: WebsiteStatus;
  error?: string;
}
