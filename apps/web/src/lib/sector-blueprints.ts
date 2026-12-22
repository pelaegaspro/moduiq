import {
  Building2,
  Code2,
  Flame,
  GraduationCap,
  HeartPulse,
  Scale,
  ShoppingBag,
  Truck,
  UtensilsCrossed,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { MeResponse } from "@/lib/api-client";
import type { LeadStage } from "@/lib/crm-constants";

export interface SectorStageDef {
  key: LeadStage;
  label: string;
  dot: string;
}

export interface SectorCustomFieldDef {
  key: string;
  label: string;
  type: "text" | "date";
  placeholder?: string;
}

export interface SectorKpiDef {
  id: "leads_total" | "ai_qualified" | "pipeline_aed" | "tasks_due";
  label: string;
  hint: string;
}

export interface SectorManifest {
  sector_key: string;
  sector_label: string;
  record_label_singular: string;
  record_label_plural: string;
  pipeline_label: string;
  tasks_label: string;
  compliance_tags: string[];
  stages: SectorStageDef[];
  custom_fields: SectorCustomFieldDef[];
  kpis: SectorKpiDef[];
  automations: string[];
}

export type SectorSlug =
  | "healthcare"
  | "logistics"
  | "oil_gas"
  | "real_estate"
  | "education"
  | "ecommerce"
  | "saas_agency"
  | "hospitality"
  | "auto_field_services"
  | "finance_legal";

export interface DubaiSectorOption {
  slug: SectorSlug;
  name: string;
  shortTag: string;
  description: string;
  icon: LucideIcon;
  accent: string;
  includedScreens: string[];
  manifest: SectorManifest;
}

export const DUBAI_SECTORS: DubaiSectorOption[] = [
  {
    slug: "healthcare",
    name: "Healthcare & Clinics",
    shortTag: "DHA · NABIDH",
    description:
      "Patient inquiries, consultations, Emirates ID & TPA insurance, and no-show recalls.",
    icon: HeartPulse,
    accent: "text-emerald-500",
    includedScreens: ["Risk Register"],
    manifest: {
      sector_key: "healthcare",
      sector_label: "Healthcare & Clinics",
      record_label_singular: "Patient",
      record_label_plural: "Patients",
      pipeline_label: "Patient Pipeline",
      tasks_label: "Follow-ups & Recalls",
      compliance_tags: [
        "Emirates ID",
        "DHA / NABIDH",
        "TPA Insurance",
        "0% / 5% VAT",
      ],
      stages: [
        { key: "new", label: "New Inquiry", dot: "bg-sky-500" },
        { key: "qualified", label: "Qualifying", dot: "bg-indigo-500" },
        { key: "proposal", label: "Consultation Booked", dot: "bg-amber-500" },
        { key: "negotiation", label: "Quote Sent", dot: "bg-orange-500" },
        { key: "won", label: "Treatment Won", dot: "bg-emerald-500" },
        { key: "lost", label: "No-Show / Closed", dot: "bg-zinc-400" },
      ],
      custom_fields: [
        {
          key: "emirates_id",
          label: "Emirates ID",
          type: "text",
          placeholder: "784-1990-1234567-1",
        },
        {
          key: "treatment_type",
          label: "Treatment / Specialty",
          type: "text",
          placeholder: "Dental Veneers, Dermatology…",
        },
        {
          key: "insurance_tpa",
          label: "Insurance / TPA",
          type: "text",
          placeholder: "Daman, Mednet, Self-Pay",
        },
        {
          key: "preferred_doctor",
          label: "Preferred Doctor",
          type: "text",
          placeholder: "Dr. Layla",
        },
      ],
      kpis: [
        {
          id: "leads_total",
          label: "Patient Inquiries",
          hint: "Meta, IG & WhatsApp leads",
        },
        {
          id: "ai_qualified",
          label: "Consult-Ready",
          hint: "Qualified or AI score ≥ 70",
        },
        {
          id: "pipeline_aed",
          label: "Treatment Pipeline (AED)",
          hint: "0% basic / 5% cosmetic VAT",
        },
        {
          id: "tasks_due",
          label: "Reminders & Recalls",
          hint: "48h/24h/2h & 90-day recalls",
        },
      ],
      automations: [
        "Bilingual EN/AR AI receptionist & booking",
        "48h / 24h / 2h WhatsApp no-show reminders",
        "90-day dental & aesthetic recall loop",
      ],
    },
  },
  {
    slug: "logistics",
    name: "Logistics & Fleet",
    shortTag: "JAFZA · Mirsal 2",
    description:
      "Freight RFQs, multi-currency quotes, Mirsal 2 customs, Mulkiya & driver renewals.",
    icon: Truck,
    accent: "text-sky-500",
    includedScreens: ["Risk Register"],
    manifest: {
      sector_key: "logistics",
      sector_label: "Logistics & Fleet",
      record_label_singular: "Shipment",
      record_label_plural: "Shipments",
      pipeline_label: "Freight & Fleet Pipeline",
      tasks_label: "Dispatch & Renewals",
      compliance_tags: [
        "Jebel Ali / JAFZA",
        "Mirsal 2",
        "12-Digit HS Code",
        "Mulkiya & Salik",
      ],
      stages: [
        { key: "new", label: "RFQ Intake", dot: "bg-sky-500" },
        { key: "qualified", label: "Rate & Pricing", dot: "bg-indigo-500" },
        { key: "proposal", label: "Quote Sent", dot: "bg-amber-500" },
        { key: "negotiation", label: "Customs / Docs", dot: "bg-orange-500" },
        { key: "won", label: "Booked / Delivered", dot: "bg-emerald-500" },
        { key: "lost", label: "Lost / Cancelled", dot: "bg-zinc-400" },
      ],
      custom_fields: [
        {
          key: "trade_lane",
          label: "Origin → Destination",
          type: "text",
          placeholder: "Jebel Ali (AEJEA) → Mumbai",
        },
        {
          key: "mode",
          label: "Mode",
          type: "text",
          placeholder: "Ocean FCL / Air / Road",
        },
        {
          key: "hs_code",
          label: "HS Code",
          type: "text",
          placeholder: "8504.40.90",
        },
        {
          key: "trn_number",
          label: "TRN / Customs Code",
          type: "text",
          placeholder: "100XXXXXXXXX003",
        },
      ],
      kpis: [
        {
          id: "leads_total",
          label: "Active RFQs & Loads",
          hint: "Air, Ocean & Road inquiries",
        },
        {
          id: "ai_qualified",
          label: "Priced / Ready",
          hint: "Ready for formal quote",
        },
        {
          id: "pipeline_aed",
          label: "Freight Pipeline (AED)",
          hint: "Multi-currency AED roll-up",
        },
        {
          id: "tasks_due",
          label: "Dispatch & Renewals",
          hint: "Mulkiya, visa & POD tasks",
        },
      ],
      automations: [
        "<60s WhatsApp instant rate & margin quote",
        "AI PDF / Bill of Lading field extraction",
        "30-day Mulkiya & driver visa renewal alerts",
      ],
    },
  },
  {
    slug: "oil_gas",
    name: "Oil, Gas & Energy",
    shortTag: "ADNOC · ICV",
    description:
      "EPC tenders & RFQs, ICV scores, ISO/HSE vault, API/DNV calibrations & MSAs.",
    icon: Flame,
    accent: "text-amber-500",
    includedScreens: ["Risk Register", "KYC & Policy Renewals"],
    manifest: {
      sector_key: "oil_gas",
      sector_label: "Oil, Gas & Energy",
      record_label_singular: "RFQ / Tender",
      record_label_plural: "RFQs & Tenders",
      pipeline_label: "Tender & RFQ Pipeline",
      tasks_label: "Bid Deadlines",
      compliance_tags: [
        "ADNOC / ICV Score",
        "ISO 9001/45001",
        "API / DNV Certs",
        "AED / USD FX",
      ],
      stages: [
        { key: "new", label: "Asset / Lead ID", dot: "bg-sky-500" },
        { key: "qualified", label: "Vendor Pre-Qual", dot: "bg-indigo-500" },
        { key: "proposal", label: "Bid Prep / BOQ", dot: "bg-amber-500" },
        {
          key: "negotiation",
          label: "Clarifications / BAFO",
          dot: "bg-orange-500",
        },
        { key: "won", label: "LoA / Contract Won", dot: "bg-emerald-500" },
        { key: "lost", label: "Lost / No-Bid", dot: "bg-zinc-400" },
      ],
      custom_fields: [
        {
          key: "rfq_ref",
          label: "RFQ / Tender Ref",
          type: "text",
          placeholder: "ADNOC-RFQ-2026-041",
        },
        {
          key: "icv_score",
          label: "ICV Score (%)",
          type: "text",
          placeholder: "74.5%",
        },
        {
          key: "certification",
          label: "API / DNV / ISO Cert",
          type: "text",
          placeholder: "API 6D, ISO 45001",
        },
        { key: "submission_deadline", label: "Bid Deadline", type: "date" },
      ],
      kpis: [
        {
          id: "leads_total",
          label: "Open RFQs & Tenders",
          hint: "NOC, IOC & EPC opportunities",
        },
        {
          id: "ai_qualified",
          label: "Pre-Qualified Bids",
          hint: "ICV & HSE verified",
        },
        {
          id: "pipeline_aed",
          label: "Tender Pipeline (AED)",
          hint: "Unweighted contract exposure",
        },
        {
          id: "tasks_due",
          label: "Bid Deadlines",
          hint: "Submissions & calibrations",
        },
      ],
      automations: [
        "AI BOQ / PDF spec parsing into RFQ fields",
        "Instant #RFQ-XXXX WhatsApp acknowledgment",
        "90 / 30-day ICV & calibration expiry alerts",
      ],
    },
  },
  {
    slug: "real_estate",
    name: "Real Estate Brokerage",
    shortTag: "RERA · Trakheesi",
    description:
      "Off-plan, secondary & leasing deals, Trakheesi permits, viewings, Form F & Ejari.",
    icon: Building2,
    accent: "text-indigo-500",
    includedScreens: ["Bookings & Deposits", "KYC & Policy Renewals"],
    manifest: {
      sector_key: "real_estate",
      sector_label: "Real Estate Brokerage",
      record_label_singular: "Property Deal",
      record_label_plural: "Property Deals",
      pipeline_label: "Property Deals Pipeline",
      tasks_label: "Viewings & Follow-ups",
      compliance_tags: [
        "Trakheesi Permit",
        "RERA / ORN / BRN",
        "Form F / Oqood",
        "Ejari & PDCs",
      ],
      stages: [
        { key: "new", label: "Portal Enquiry", dot: "bg-sky-500" },
        { key: "qualified", label: "Qualified Buyer", dot: "bg-indigo-500" },
        { key: "proposal", label: "Viewing / Shortlist", dot: "bg-amber-500" },
        { key: "negotiation", label: "Offer / Form F", dot: "bg-orange-500" },
        { key: "won", label: "Oqood / Ejari Closed", dot: "bg-emerald-500" },
        { key: "lost", label: "Lost / Disqualified", dot: "bg-zinc-400" },
      ],
      custom_fields: [
        {
          key: "community_tower",
          label: "Community / Tower",
          type: "text",
          placeholder: "Dubai Marina, Downtown, JVC",
        },
        {
          key: "deal_type",
          label: "Deal Type",
          type: "text",
          placeholder: "Off-Plan / Secondary / Leasing",
        },
        {
          key: "trakheesi_permit",
          label: "Trakheesi Permit #",
          type: "text",
          placeholder: "7123456789",
        },
        {
          key: "financing",
          label: "Cash / Mortgage",
          type: "text",
          placeholder: "Cash / Pre-Approved",
        },
      ],
      kpis: [
        {
          id: "leads_total",
          label: "Active Enquiries",
          hint: "PF, Bayut, Meta & WhatsApp",
        },
        {
          id: "ai_qualified",
          label: "Viewing-Ready",
          hint: "Budget & timeline confirmed",
        },
        {
          id: "pipeline_aed",
          label: "Deal Pipeline (AED)",
          hint: "Commission & gross value",
        },
        {
          id: "tasks_due",
          label: "Viewings & Follow-ups",
          hint: "<3 min SLA & 48h checks",
        },
      ],
      automations: [
        "Property Finder & Bayut <60s lead capture",
        "AI WhatsApp budget & mortgage qualifier",
        "48h stagnation & Trakheesi expiry alerts",
      ],
    },
  },
  {
    slug: "education",
    name: "Education & Academy",
    shortTag: "KHDA · VATGED1",
    description:
      "Student inquiries, counseling, doc verification, Tabby/Tamara fees & batch seats.",
    icon: GraduationCap,
    accent: "text-violet-500",
    includedScreens: ["Retainers & Renewals"],
    manifest: {
      sector_key: "education",
      sector_label: "Education & Academy",
      record_label_singular: "Student",
      record_label_plural: "Students",
      pipeline_label: "Admissions Pipeline",
      tasks_label: "Counselor Queue",
      compliance_tags: [
        "KHDA Permit",
        "Emirates ID",
        "Tabby / Tamara",
        "VATGED1 5% / 0%",
      ],
      stages: [
        { key: "new", label: "New Inquiry", dot: "bg-sky-500" },
        { key: "qualified", label: "Counseling Done", dot: "bg-indigo-500" },
        { key: "proposal", label: "Doc Verification", dot: "bg-amber-500" },
        { key: "negotiation", label: "Offer / Fee Link", dot: "bg-orange-500" },
        { key: "won", label: "Enrolled", dot: "bg-emerald-500" },
        { key: "lost", label: "Dropped / Deferred", dot: "bg-zinc-400" },
      ],
      custom_fields: [
        {
          key: "course_name",
          label: "Course / Program",
          type: "text",
          placeholder: "Data Analytics Bootcamp",
        },
        { key: "batch_date", label: "Batch Start Date", type: "date" },
        {
          key: "emirates_id",
          label: "Emirates ID",
          type: "text",
          placeholder: "784-1998-1234567-1",
        },
        {
          key: "payment_mode",
          label: "Fee Plan",
          type: "text",
          placeholder: "Full / Tabby BNPL / Corporate",
        },
      ],
      kpis: [
        {
          id: "leads_total",
          label: "Student Inquiries",
          hint: "Paid ads, portals & WhatsApp",
        },
        {
          id: "ai_qualified",
          label: "Counseling Ready",
          hint: "Eligible & batch matched",
        },
        {
          id: "pipeline_aed",
          label: "Admissions Value (AED)",
          hint: "VATGED1 5% / 0% courses",
        },
        {
          id: "tasks_due",
          label: "Counselor Queue",
          hint: "Follow-ups & fee reminders",
        },
      ],
      automations: [
        "Bilingual EN/AR AI syllabus & eligibility chat",
        "24h drop-off & missing document nudges",
        "Batch start & fee installment reminders",
      ],
    },
  },
  {
    slug: "ecommerce",
    name: "E-commerce & D2C",
    shortTag: "COD · RTO",
    description:
      "Abandoned checkouts, COD verification, courier tracking, NDR exceptions, and returns.",
    icon: ShoppingBag,
    accent: "text-pink-500",
    includedScreens: ["COD & Returns Tracker"],
    manifest: {
      sector_key: "ecommerce",
      sector_label: "E-commerce & D2C",
      record_label_singular: "Order",
      record_label_plural: "Orders",
      pipeline_label: "Orders & Recovery",
      tasks_label: "COD & Delivery Follow-ups",
      compliance_tags: [
        "UAE 5% VAT",
        "India GST / E-way",
        "COD Verification",
        "WhatsApp Opt-in",
      ],
      stages: [
        { key: "new", label: "Abandoned Cart", dot: "bg-sky-500" },
        { key: "qualified", label: "COD Unverified", dot: "bg-indigo-500" },
        { key: "proposal", label: "Confirmed / Prepaid", dot: "bg-amber-500" },
        { key: "negotiation", label: "Out for Delivery", dot: "bg-orange-500" },
        { key: "won", label: "Delivered", dot: "bg-emerald-500" },
        { key: "lost", label: "RTO / Returned", dot: "bg-zinc-400" },
      ],
      custom_fields: [
        {
          key: "order_id",
          label: "Order ID",
          type: "text",
          placeholder: "#ORD-4821",
        },
        {
          key: "payment_method",
          label: "Payment Method",
          type: "text",
          placeholder: "COD / Prepaid / UPI",
        },
        {
          key: "awb_tracking",
          label: "AWB / Courier",
          type: "text",
          placeholder: "Aramex / Shiprocket",
        },
        {
          key: "rto_risk",
          label: "RTO Risk",
          type: "text",
          placeholder: "Low / Medium / High",
        },
      ],
      kpis: [
        {
          id: "leads_total",
          label: "Active Orders",
          hint: "Carts, COD & in-transit",
        },
        {
          id: "ai_qualified",
          label: "Verified / Ready",
          hint: "Confirmed or score ≥ 70",
        },
        {
          id: "pipeline_aed",
          label: "Order Value (AED)",
          hint: "Gross active order value",
        },
        {
          id: "tasks_due",
          label: "COD & NDR Queue",
          hint: "Calls & exceptions due",
        },
      ],
      automations: [
        "Instant COD confirmation & prepaid link nudge",
        "30-minute abandoned checkout recovery",
        "Proactive delivery & NDR reschedule alerts",
      ],
    },
  },
  {
    slug: "saas_agency",
    name: "B2B SaaS & Agencies",
    shortTag: "ARR · SOW",
    description:
      "Discovery, scoping, SOW & retainer tracking, delivery handoff, and renewals.",
    icon: Code2,
    accent: "text-cyan-500",
    includedScreens: ["Retainers & Renewals"],
    manifest: {
      sector_key: "saas_agency",
      sector_label: "B2B SaaS & Agencies",
      record_label_singular: "Deal",
      record_label_plural: "Deals",
      pipeline_label: "Sales Pipeline",
      tasks_label: "Follow-ups & Renewals",
      compliance_tags: [
        "TRN / GSTIN",
        "SOW & MSA",
        "Reverse Charge",
        "Multi-Currency",
      ],
      stages: [
        { key: "new", label: "Lead", dot: "bg-sky-500" },
        { key: "qualified", label: "Discovery", dot: "bg-indigo-500" },
        { key: "proposal", label: "Scoping", dot: "bg-amber-500" },
        { key: "negotiation", label: "Proposal / SOW", dot: "bg-orange-500" },
        { key: "won", label: "Closed-Won", dot: "bg-emerald-500" },
        { key: "lost", label: "Closed-Lost", dot: "bg-zinc-400" },
      ],
      custom_fields: [
        {
          key: "billing_model",
          label: "Billing Model",
          type: "text",
          placeholder: "Retainer / ARR / Fixed Fee",
        },
        {
          key: "mrr_aed",
          label: "Monthly Value (AED)",
          type: "text",
          placeholder: "15000",
        },
        { key: "renewal_date", label: "Renewal Date", type: "date" },
        {
          key: "sow_status",
          label: "SOW Status",
          type: "text",
          placeholder: "Draft / Review / Signed",
        },
      ],
      kpis: [
        {
          id: "leads_total",
          label: "Active Deals",
          hint: "Inbound & outbound",
        },
        {
          id: "ai_qualified",
          label: "Discovery Qualified",
          hint: "ICP fit or score ≥ 70",
        },
        {
          id: "pipeline_aed",
          label: "Pipeline Value (AED)",
          hint: "TCV & recurring deals",
        },
        {
          id: "tasks_due",
          label: "Action Items",
          hint: "Proposals, QBRs & renewals",
        },
      ],
      automations: [
        "Closed-Won to onboarding & billing handoff",
        "AI inbound qualification & routing",
        "90 / 60 / 30-day renewal reminders",
      ],
    },
  },
  {
    slug: "hospitality",
    name: "Hospitality & Travel",
    shortTag: "VIP · Visa",
    description:
      "Guest inquiries, itineraries, deposit tracking, passport/visa checks, and VIP tiers.",
    icon: UtensilsCrossed,
    accent: "text-rose-500",
    includedScreens: ["Bookings & Deposits"],
    manifest: {
      sector_key: "hospitality",
      sector_label: "Hospitality, Travel & Events",
      record_label_singular: "Booking",
      record_label_plural: "Bookings",
      pipeline_label: "Bookings Pipeline",
      tasks_label: "Guest & Visa Tasks",
      compliance_tags: [
        "UAE 5% VAT",
        "Tourism Dirham",
        "Passport 6-Mo Rule",
        "Visa Tracking",
      ],
      stages: [
        { key: "new", label: "New Inquiry", dot: "bg-sky-500" },
        { key: "qualified", label: "Qualified", dot: "bg-indigo-500" },
        { key: "proposal", label: "Itinerary Sent", dot: "bg-amber-500" },
        { key: "negotiation", label: "Deposit Pending", dot: "bg-orange-500" },
        { key: "won", label: "Confirmed", dot: "bg-emerald-500" },
        { key: "lost", label: "Cancelled", dot: "bg-zinc-400" },
      ],
      custom_fields: [
        {
          key: "travel_date",
          label: "Check-in / Event Date",
          type: "date",
        },
        {
          key: "guest_count",
          label: "Guests / Covers",
          type: "text",
          placeholder: "4 Adults, 2 Kids",
        },
        {
          key: "vip_tier",
          label: "VIP Tier",
          type: "text",
          placeholder: "Standard / Gold / VVIP",
        },
        {
          key: "visa_status",
          label: "Visa Status",
          type: "text",
          placeholder: "Not Needed / Pending / Approved",
        },
      ],
      kpis: [
        {
          id: "leads_total",
          label: "Booking Inquiries",
          hint: "Leisure, corporate & events",
        },
        {
          id: "ai_qualified",
          label: "Quote Ready",
          hint: "Dates & budget confirmed",
        },
        {
          id: "pipeline_aed",
          label: "Booking Value (AED)",
          hint: "Incl. packages & deposits",
        },
        {
          id: "tasks_due",
          label: "Guest Checklist",
          hint: "Deposits, visas & follow-ups",
        },
      ],
      automations: [
        "Instant EN/AR concierge inquiry reply",
        "48-hour deposit & reservation reminders",
        "Passport validity & visa checklist alerts",
      ],
    },
  },
  {
    slug: "auto_field_services",
    name: "Auto & Field Services",
    shortTag: "AMC · Dispatch",
    description:
      "Vehicle sales, rentals, test drives, HVAC/AMC contracts, dispatch, and job cards.",
    icon: Wrench,
    accent: "text-orange-500",
    includedScreens: ["AMC & Job Cards"],
    manifest: {
      sector_key: "auto_field_services",
      sector_label: "Automotive & Field Services",
      record_label_singular: "Job / Inquiry",
      record_label_plural: "Jobs & Inquiries",
      pipeline_label: "Sales & Service Board",
      tasks_label: "Dispatch & AMC Tasks",
      compliance_tags: [
        "RTA / Salik",
        "FTA VAT",
        "AMC SLA",
        "Digital Job Cards",
      ],
      stages: [
        { key: "new", label: "Request / Inquiry", dot: "bg-sky-500" },
        { key: "qualified", label: "Matched / Triaged", dot: "bg-indigo-500" },
        { key: "proposal", label: "Slot / Quote Sent", dot: "bg-amber-500" },
        { key: "negotiation", label: "Dispatched / Docs", dot: "bg-orange-500" },
        { key: "won", label: "Completed / Handover", dot: "bg-emerald-500" },
        { key: "lost", label: "Closed / Cancelled", dot: "bg-zinc-400" },
      ],
      custom_fields: [
        {
          key: "vin_or_asset",
          label: "VIN / Asset Serial",
          type: "text",
          placeholder: "VIN or HVAC Unit ID",
        },
        {
          key: "site_address",
          label: "Site / Branch",
          type: "text",
          placeholder: "Al Quoz, Dubai",
        },
        { key: "amc_expiry", label: "AMC / Warranty Expiry", type: "date" },
        {
          key: "technician",
          label: "Assigned Tech / Rep",
          type: "text",
          placeholder: "Technician name",
        },
      ],
      kpis: [
        {
          id: "leads_total",
          label: "Active Jobs",
          hint: "Sales, rentals & service",
        },
        {
          id: "ai_qualified",
          label: "Ready to Dispatch",
          hint: "Slot or quote confirmed",
        },
        {
          id: "pipeline_aed",
          label: "Pipeline Value (AED)",
          hint: "Quotes & AMC contracts",
        },
        {
          id: "tasks_due",
          label: "Pending Dispatch",
          hint: "Open SLA & PM tasks",
        },
      ],
      automations: [
        "Dubizzle / Meta lead instant slot booking",
        "60 / 30 / 7-day AMC renewal reminders",
        "Emergency SLA breach supervisor escalation",
      ],
    },
  },
  {
    slug: "finance_legal",
    name: "Finance, Legal & Insurance",
    shortTag: "KYC · AML",
    description:
      "Client intake, conflict checks, KYC/AML verification, retainers, and policy renewals.",
    icon: Scale,
    accent: "text-teal-500",
    includedScreens: ["KYC & Policy Renewals", "Risk Register"],
    manifest: {
      sector_key: "finance_legal",
      sector_label: "Finance, Legal & Insurance",
      record_label_singular: "Client",
      record_label_plural: "Clients",
      pipeline_label: "Advisory & Policy Pipeline",
      tasks_label: "Compliance & Renewals",
      compliance_tags: [
        "KYC / AML",
        "DIFC / ADGM",
        "UAE DNFBP / goAML",
        "IRDAI / DPDP",
      ],
      stages: [
        { key: "new", label: "Client Intake", dot: "bg-sky-500" },
        { key: "qualified", label: "Conflict Check", dot: "bg-indigo-500" },
        { key: "proposal", label: "KYC / AML Gate", dot: "bg-amber-500" },
        { key: "negotiation", label: "Quote & Retainer", dot: "bg-orange-500" },
        { key: "won", label: "Active / Bound", dot: "bg-emerald-500" },
        { key: "lost", label: "Declined / Expired", dot: "bg-zinc-400" },
      ],
      custom_fields: [
        {
          key: "id_tax_no",
          label: "Emirates ID / PAN / TRN",
          type: "text",
          placeholder: "784-... or TRN",
        },
        {
          key: "kyc_status",
          label: "KYC / AML Status",
          type: "text",
          placeholder: "Pending / Verified / EDD",
        },
        {
          key: "case_policy_no",
          label: "Policy / Matter No.",
          type: "text",
          placeholder: "POL-2026-104",
        },
        {
          key: "renewal_date",
          label: "Renewal / Hearing Date",
          type: "date",
        },
      ],
      kpis: [
        {
          id: "leads_total",
          label: "Active Clients",
          hint: "Matters, policies & intakes",
        },
        {
          id: "ai_qualified",
          label: "KYC Cleared",
          hint: "Verified or score ≥ 70",
        },
        {
          id: "pipeline_aed",
          label: "Retainer / Premium (AED)",
          hint: "Active advisory value",
        },
        {
          id: "tasks_due",
          label: "Filings & Renewals",
          hint: "Deadlines & doc chases",
        },
      ],
      automations: [
        "90 / 45 / 30-day policy & filing reminders",
        "Automated KYC document follow-ups",
        "SLA escalation for stalled reviews",
      ],
    },
  },
];

const FALLBACK_MANIFEST = DUBAI_SECTORS[1].manifest; // logistics

export function getSectorIcon(sectorKey: string | undefined): LucideIcon {
  const found = DUBAI_SECTORS.find(
    (s) => s.slug === sectorKey || (sectorKey === "fleet" && s.slug === "logistics")
  );
  return found?.icon ?? Truck;
}

/**
 * Resolve the active tenant's sector blueprint manifest from GET /me,
 * falling back cleanly to the local catalog definition if needed.
 */
export function resolveSectorManifest(
  me: MeResponse | undefined
): SectorManifest {
  const raw = me?.blueprint?.manifest as Partial<SectorManifest> | undefined;
  if (
    raw &&
    typeof raw.pipeline_label === "string" &&
    Array.isArray(raw.stages) &&
    raw.stages.length > 0
  ) {
    return {
      sector_key: raw.sector_key ?? me?.blueprint?.slug ?? "logistics",
      sector_label:
        raw.sector_label ?? me?.blueprint?.display_name ?? "Operations CRM",
      record_label_singular: raw.record_label_singular ?? "Lead",
      record_label_plural: raw.record_label_plural ?? "Leads",
      pipeline_label: raw.pipeline_label,
      tasks_label: raw.tasks_label ?? "Tasks & Follow-ups",
      compliance_tags: Array.isArray(raw.compliance_tags)
        ? raw.compliance_tags
        : [],
      stages: raw.stages,
      custom_fields: Array.isArray(raw.custom_fields) ? raw.custom_fields : [],
      kpis: Array.isArray(raw.kpis) ? raw.kpis : FALLBACK_MANIFEST.kpis,
      automations: Array.isArray(raw.automations) ? raw.automations : [],
    };
  }

  const slug = me?.blueprint?.slug;
  const matched = DUBAI_SECTORS.find(
    (s) => s.slug === slug || (slug === "fleet" && s.slug === "logistics")
  );
  return matched?.manifest ?? FALLBACK_MANIFEST;
}

export function getStageLabel(
  manifest: SectorManifest,
  stageKey: LeadStage
): { label: string; dot: string } {
  const found = manifest.stages.find((s) => s.key === stageKey);
  return found ?? { label: stageKey, dot: "bg-zinc-400" };
}
