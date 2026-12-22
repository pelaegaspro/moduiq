import type { DynamicManifestV2 } from "@/lib/dynamic-manifest";

export type TemplateCategory =
  | "Sales & Pipeline"
  | "WhatsApp & Support"
  | "Healthcare & Clinics"
  | "E-commerce & Retail"
  | "Real Estate & Property"
  | "Logistics & Fleet"
  | "Oil, Gas & Industrial"
  | "Education & Training"
  | "Hospitality & Travel"
  | "Auto & Field Services"
  | "Finance, Legal & Insurance"
  | "Operations & HR";

export const TEMPLATE_CATEGORIES: TemplateCategory[] = [
  "Sales & Pipeline",
  "WhatsApp & Support",
  "Healthcare & Clinics",
  "E-commerce & Retail",
  "Real Estate & Property",
  "Logistics & Fleet",
  "Oil, Gas & Industrial",
  "Education & Training",
  "Hospitality & Travel",
  "Auto & Field Services",
  "Finance, Legal & Insurance",
  "Operations & HR",
];

type AllowedIcon =
  | "shield_alert"
  | "layers"
  | "clipboard_check"
  | "file_text"
  | "activity"
  | "briefcase"
  | "package"
  | "building";

type RawField =
  | [key: string, label: string, type: "text" | "number" | "currency_aed" | "date" | "boolean", required?: boolean]
  | [key: string, label: string, type: "select", options: string[], required?: boolean];

export interface CatalogTemplate {
  slug: string;
  title: string;
  description: string;
  category: TemplateCategory;
  icon: AllowedIcon;
  /** Sector slugs where this template is recommended by default. */
  sectors: string[];
  statuses: Array<{ key: string; label: string }>;
  fields: DynamicManifestV2["fields"];
}

function makeSlugKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
}

function tpl(
  slug: string,
  title: string,
  description: string,
  category: TemplateCategory,
  icon: AllowedIcon,
  sectors: string[],
  statusLabels: [string, string, string, string],
  rawFields: RawField[]
): CatalogTemplate {
  return {
    slug,
    title,
    description,
    category,
    icon,
    sectors,
    statuses: statusLabels.map((label) => ({
      key: makeSlugKey(label),
      label,
    })),
    fields: rawFields.map((f) => {
      if (f[2] === "select") {
        return {
          key: f[0],
          label: f[1],
          type: "select",
          options: f[3],
          required: f[4] ?? true,
        };
      }
      return {
        key: f[0],
        label: f[1],
        type: f[2],
        required: f[3] ?? false,
      };
    }),
  };
}

/**
 * 109 curated, ready-to-install v2.0 screen templates across 12 business categories.
 * Every template compiles to a closed-schema manifest validated by apps/api POST /modules/manifests.
 */
export const TEMPLATE_CATALOG: CatalogTemplate[] = [
  // ── 1. Sales & Pipeline (10) ───────────────────────────────────────────
  tpl("deal_room", "Deal Room", "Track active opportunities, stakeholders, and close plans.", "Sales & Pipeline", "briefcase", ["saas_agency", "real_estate", "oil_gas"], ["Discovery", "Proposal", "Negotiation", "Closed Won"], [
    ["account", "Account Name", "text", true],
    ["value_aed", "Deal Value (AED)", "currency_aed", false],
    ["close_date", "Target Close", "date", false],
    ["stage_risk", "Risk Level", "select", ["Low", "Medium", "High"], true],
  ]),
  tpl("partner_referrals", "Partner Referrals", "Track inbound referrals, channel partners, and payouts.", "Sales & Pipeline", "briefcase", ["saas_agency", "real_estate", "finance_legal"], ["Received", "Qualified", "Converted", "Paid"], [
    ["partner_name", "Partner Name", "text", true],
    ["referred_client", "Referred Client", "text", true],
    ["commission_aed", "Commission (AED)", "currency_aed", false],
  ]),
  tpl("quote_tracker", "Quote Tracker", "Manage sent quotations, validity dates, and approvals.", "Sales & Pipeline", "file_text", ["logistics", "oil_gas", "auto_field_services", "saas_agency"], ["Draft", "Sent", "Approved", "Expired"], [
    ["quote_no", "Quote No.", "text", true],
    ["client_name", "Client", "text", true],
    ["amount_aed", "Amount (AED)", "currency_aed", false],
    ["valid_until", "Valid Until", "date", false],
  ]),
  tpl("rfp_bid_log", "RFP & Bid Log", "Track tender submissions, deadlines, and win status.", "Sales & Pipeline", "clipboard_check", ["oil_gas", "logistics", "saas_agency"], ["Reviewing", "Preparing", "Submitted", "Awarded"], [
    ["rfp_ref", "RFP Ref", "text", true],
    ["issuer", "Issuer", "text", true],
    ["bid_value_aed", "Bid Value (AED)", "currency_aed", false],
    ["deadline", "Submission Date", "date", false],
  ]),
  tpl("upsell_pipeline", "Upsell & Expansion", "Track cross-sell opportunities across existing accounts.", "Sales & Pipeline", "activity", ["saas_agency", "education", "healthcare"], ["Identified", "Pitched", "Negotiating", "Expanded"], [
    ["customer", "Customer", "text", true],
    ["addon_name", "Add-on / Service", "text", true],
    ["mrr_aed", "Added Value (AED)", "currency_aed", false],
  ]),
  tpl("lost_winback", "Lost Deal Win-back", "Re-engage stalled or lost opportunities every quarter.", "Sales & Pipeline", "layers", ["saas_agency", "real_estate", "ecommerce", "education"], ["Dormant", "Re-engaged", "Re-quoted", "Recovered"], [
    ["contact_name", "Contact", "text", true],
    ["lost_reason", "Original Reason", "select", ["Price", "Timing", "Competitor", "No Response"], true],
    ["retry_date", "Re-contact Date", "date", false],
  ]),
  tpl("enterprise_accounts", "Enterprise Account Plan", "Map key accounts, executive sponsors, and QBR dates.", "Sales & Pipeline", "building", ["saas_agency", "oil_gas", "logistics"], ["Mapping", "Active", "QBR Scheduled", "Renewing"], [
    ["company", "Company", "text", true],
    ["sponsor", "Exec Sponsor", "text", false],
    ["arr_aed", "Annual Value (AED)", "currency_aed", false],
    ["qbr_date", "Next QBR", "date", false],
  ]),
  tpl("demo_bookings", "Demo & Call Bookings", "Track scheduled product demos, no-shows, and outcomes.", "Sales & Pipeline", "clipboard_check", ["saas_agency", "education", "real_estate"], ["Booked", "Confirmed", "Completed", "No-Show"], [
    ["prospect", "Prospect Name", "text", true],
    ["demo_date", "Demo Date", "date", false],
    ["owner_rep", "Assigned Rep", "text", false],
    ["outcome", "Outcome", "select", ["Pending", "Qualified", "Follow-up", "Not a Fit"], true],
  ]),
  tpl("commission_log", "Sales Commission Log", "Calculate rep commissions and monthly payout status.", "Sales & Pipeline", "file_text", ["real_estate", "auto_field_services", "saas_agency", "finance_legal"], ["Pending", "Verified", "Approved", "Paid"], [
    ["rep_name", "Sales Rep", "text", true],
    ["deal_ref", "Deal / Invoice Ref", "text", true],
    ["payout_aed", "Commission (AED)", "currency_aed", false],
  ]),
  tpl("territory_tracker", "Territory Coverage", "Assign regions, targets, and outreach status per rep.", "Sales & Pipeline", "building", ["logistics", "oil_gas", "auto_field_services"], ["Unassigned", "Assigned", "Active", "Target Hit"], [
    ["region", "Emirate / Region", "text", true],
    ["rep_name", "Owner", "text", true],
    ["target_aed", "Target (AED)", "currency_aed", false],
  ]),

  // ── 2. WhatsApp & Support (9) ──────────────────────────────────────────
  tpl("support_tickets", "Support Tickets", "Track customer issues, priority, and resolution status.", "WhatsApp & Support", "clipboard_check", ["ecommerce", "saas_agency", "healthcare", "hospitality"], ["Open", "In Progress", "Waiting", "Resolved"], [
    ["customer", "Customer", "text", true],
    ["channel", "Channel", "select", ["WhatsApp", "Email", "Phone", "Instagram"], true],
    ["priority", "Priority", "select", ["Low", "Medium", "High", "Urgent"], true],
    ["due_date", "SLA Due", "date", false],
  ]),
  tpl("wa_broadcasts", "Broadcast Campaigns", "Plan approved WhatsApp campaigns and track replies.", "WhatsApp & Support", "activity", ["ecommerce", "healthcare", "real_estate", "hospitality", "education"], ["Draft", "Scheduled", "Sent", "Reviewed"], [
    ["campaign", "Campaign Name", "text", true],
    ["audience", "Segment", "text", true],
    ["send_date", "Send Date", "date", false],
    ["reply_count", "Replies", "number", false],
  ]),
  tpl("faq_knowledge", "FAQ & Reply Snippets", "Store approved bilingual responses and objection scripts.", "WhatsApp & Support", "file_text", ["healthcare", "ecommerce", "hospitality", "education", "real_estate"], ["Draft", "In Review", "Approved", "Archived"], [
    ["topic", "Topic", "text", true],
    ["language", "Language", "select", ["English", "Arabic", "EN / AR", "Hindi"], true],
    ["category", "Category", "select", ["Pricing", "Booking", "Policy", "Delivery"], true],
  ]),
  tpl("sla_escalations", "SLA Escalations", "Flag overdue chats or requests needing supervisor action.", "WhatsApp & Support", "shield_alert", ["logistics", "auto_field_services", "finance_legal", "healthcare"], ["Flagged", "Assigned", "Mitigating", "Closed"], [
    ["ticket_ref", "Reference", "text", true],
    ["assignee", "Supervisor", "text", true],
    ["severity", "Severity", "select", ["medium", "high", "critical"], true],
    ["target_date", "Resolve By", "date", false],
  ]),
  tpl("csat_feedback", "CSAT & Reviews", "Log post-service ratings and follow up on low scores.", "WhatsApp & Support", "activity", ["healthcare", "hospitality", "ecommerce", "auto_field_services"], ["Requested", "Received", "Follow-up", "Closed"], [
    ["customer", "Customer", "text", true],
    ["score", "Rating (1-5)", "number", false],
    ["sentiment", "Sentiment", "select", ["Positive", "Neutral", "Negative"], true],
  ]),
  tpl("unanswered_chats", "Unanswered Chats", "Track missed WhatsApp or Instagram inquiries for callback.", "WhatsApp & Support", "clipboard_check", ["real_estate", "healthcare", "ecommerce", "education"], ["Missed", "Assigned", "Contacted", "Resolved"], [
    ["contact", "Contact Name", "text", true],
    ["phone", "Phone", "text", true],
    ["channel", "Source", "select", ["WhatsApp", "Instagram", "Meta Ads", "Web"], true],
  ]),
  tpl("vip_concierge", "VIP Concierge Queue", "Prioritize high-value clients with white-glove follow-up.", "WhatsApp & Support", "briefcase", ["hospitality", "real_estate", "healthcare", "finance_legal"], ["New Request", "Coordinating", "Confirmed", "Completed"], [
    ["guest_name", "Client Name", "text", true],
    ["tier", "Tier", "select", ["Gold", "Platinum", "VVIP"], true],
    ["request_date", "Target Date", "date", false],
  ]),
  tpl("complaint_log", "Complaint Register", "Document service complaints, root causes, and remedies.", "WhatsApp & Support", "shield_alert", ["healthcare", "hospitality", "ecommerce", "logistics"], ["Logged", "Investigating", "Remedied", "Closed"], [
    ["customer", "Customer", "text", true],
    ["issue_type", "Category", "select", ["Delay", "Billing", "Quality", "Service"], true],
    ["refund_aed", "Adjustment (AED)", "currency_aed", false],
  ]),
  tpl("callback_queue", "Callback Queue", "Schedule outbound callbacks for leads requesting a call.", "WhatsApp & Support", "clipboard_check", ["education", "real_estate", "auto_field_services", "finance_legal"], ["Queued", "Attempted", "Connected", "Closed"], [
    ["lead_name", "Contact", "text", true],
    ["phone", "Phone", "text", true],
    ["callback_date", "Callback Date", "date", false],
  ]),

  // ── 3. Healthcare & Clinics (9) ────────────────────────────────────────
  tpl("dental_lab_cases", "Dental Lab Cases", "Track crowns, veneers, and aligner lab turnaround.", "Healthcare & Clinics", "clipboard_check", ["healthcare"], ["Impression Sent", "In Lab", "Ready", "Fitted"], [
    ["patient_name", "Patient", "text", true],
    ["lab_name", "Lab Partner", "text", true],
    ["case_type", "Case Type", "select", ["Veneers", "Crown", "Aligners", "Implant"], true],
    ["due_date", "Return Date", "date", false],
  ]),
  tpl("patient_recalls", "Patient Recall Tracker", "Manage 90-day dental, skin, and checkup recalls.", "Healthcare & Clinics", "activity", ["healthcare"], ["Due Soon", "Messaged", "Booked", "Completed"], [
    ["patient_name", "Patient", "text", true],
    ["treatment", "Last Treatment", "text", true],
    ["recall_date", "Recall Date", "date", false],
    ["doctor", "Doctor", "text", false],
  ]),
  tpl("insurance_claims", "Insurance & TPA Claims", "Track pre-approvals, submissions, and claim settlements.", "Healthcare & Clinics", "file_text", ["healthcare"], ["Pre-Auth", "Submitted", "Resubmission", "Settled"], [
    ["patient_name", "Patient", "text", true],
    ["tpa", "TPA / Insurer", "select", ["Daman", "Mednet", "NAS", "AXA / GIG", "Nextcare"], true],
    ["claim_aed", "Claim Amount (AED)", "currency_aed", false],
    ["claim_date", "Submitted Date", "date", false],
  ]),
  tpl("consent_forms", "Patient Consent Forms", "Track signed procedure consents and ID verification.", "Healthcare & Clinics", "shield_alert", ["healthcare"], ["Pending", "Sent", "Signed", "Archived"], [
    ["patient_name", "Patient", "text", true],
    ["procedure", "Procedure", "text", true],
    ["visit_date", "Procedure Date", "date", false],
  ]),
  tpl("clinic_equipment", "Medical Equipment Log", "Monitor calibrations, service dates, and warranties.", "Healthcare & Clinics", "clipboard_check", ["healthcare"], ["Active", "Service Due", "In Repair", "Cleared"], [
    ["device_name", "Device", "text", true],
    ["serial_no", "Serial No.", "text", true],
    ["next_service", "Next Service", "date", false],
  ]),
  tpl("pharmacy_stock", "Pharmacy & Consumables", "Track reorder levels and expiry dates for clinic supplies.", "Healthcare & Clinics", "package", ["healthcare"], ["In Stock", "Low Stock", "Ordered", "Received"], [
    ["item_name", "Item", "text", true],
    ["qty", "Quantity", "number", false],
    ["expiry_date", "Batch Expiry", "date", false],
  ]),
  tpl("referral_doctors", "Referral Doctors", "Manage partner clinics and specialist patient referrals.", "Healthcare & Clinics", "briefcase", ["healthcare"], ["Active", "Referred", "Consulted", "Inactive"], [
    ["doctor_name", "Doctor / Clinic", "text", true],
    ["specialty", "Specialty", "text", true],
    ["patient_count", "Referrals", "number", false],
  ]),
  tpl("lab_results_log", "Lab Results Follow-up", "Ensure lab reports are reviewed and shared with patients.", "Healthcare & Clinics", "file_text", ["healthcare"], ["Pending Lab", "Received", "Reviewed", "Shared"], [
    ["patient_name", "Patient", "text", true],
    ["test_type", "Test Type", "text", true],
    ["report_date", "Expected Date", "date", false],
  ]),
  tpl("sterilization_log", "Sterilization & Audit Log", "Daily autoclave cycles and DHA inspection readiness.", "Healthcare & Clinics", "shield_alert", ["healthcare"], ["Scheduled", "Logged", "Verified", "Flagged"], [
    ["room_unit", "Room / Unit", "text", true],
    ["cycle_date", "Check Date", "date", false],
    ["passed", "Passed Check", "boolean", false],
  ]),

  // ── 4. E-commerce & Retail (9) ─────────────────────────────────────────
  tpl("rma_returns", "Returns & RMA Log", "Track return pickups, inspections, and refunds.", "E-commerce & Retail", "package", ["ecommerce"], ["Requested", "Pickup Booked", "Inspected", "Refunded"], [
    ["order_ref", "Order ID", "text", true],
    ["reason", "Return Reason", "select", ["Wrong Size", "Damaged", "Changed Mind", "Defective"], true],
    ["refund_aed", "Refund (AED)", "currency_aed", false],
  ]),
  tpl("influencer_seeding", "Influencer Seeding", "Manage creator gifting, promo codes, and content posts.", "E-commerce & Retail", "activity", ["ecommerce"], ["Shortlisted", "Shipped", "Posted", "Completed"], [
    ["creator", "Creator Handle", "text", true],
    ["platform", "Platform", "select", ["Instagram", "TikTok", "YouTube", "Snapchat"], true],
    ["fee_aed", "Fee (AED)", "currency_aed", false],
  ]),
  tpl("supplier_pos", "Supplier Purchase Orders", "Track PO approvals, ETAs, and warehouse receiving.", "E-commerce & Retail", "file_text", ["ecommerce", "logistics"], ["Draft", "Issued", "In Transit", "Received"], [
    ["po_no", "PO Number", "text", true],
    ["supplier", "Supplier", "text", true],
    ["total_aed", "PO Value (AED)", "currency_aed", false],
    ["eta", "Expected Arrival", "date", false],
  ]),
  tpl("wholesale_inquiries", "Wholesale & B2B Orders", "Manage bulk retail inquiries, MOQs, and trade terms.", "E-commerce & Retail", "briefcase", ["ecommerce"], ["Inquiry", "Quoted", "Invoiced", "Shipped"], [
    ["buyer", "Store / Buyer", "text", true],
    ["units", "Qty (Units)", "number", false],
    ["value_aed", "Order Value (AED)", "currency_aed", false],
  ]),
  tpl("flash_sale_tracker", "Campaign & Flash Sales", "Coordinate promo launches, discounts, and inventory prep.", "E-commerce & Retail", "activity", ["ecommerce"], ["Planning", "Ready", "Live", "Wrapped"], [
    ["campaign", "Promo Name", "text", true],
    ["start_date", "Launch Date", "date", false],
    ["target_aed", "Target Sales (AED)", "currency_aed", false],
  ]),
  tpl("damaged_claims", "Courier Damage Claims", "File and recover compensation for lost or damaged parcels.", "E-commerce & Retail", "shield_alert", ["ecommerce", "logistics"], ["Filed", "Courier Review", "Approved", "Recovered"], [
    ["awb", "AWB Tracking", "text", true],
    ["courier", "Courier", "select", ["Aramex", "Shiprocket", "DHL", "Delhivery"], true],
    ["claim_aed", "Claim (AED)", "currency_aed", false],
  ]),
  tpl("loyalty_vip", "VIP & Repeat Buyers", "Track high-LTV buyers for early drops and retention.", "E-commerce & Retail", "briefcase", ["ecommerce"], ["Active", "At Risk", "VIP", "Churned"], [
    ["customer", "Customer", "text", true],
    ["ltv_aed", "Lifetime Value (AED)", "currency_aed", false],
    ["last_order", "Last Order", "date", false],
  ]),
  tpl("preorder_queue", "Pre-Order Queue", "Manage waitlist deposits and stock allocation.", "E-commerce & Retail", "package", ["ecommerce"], ["Waitlisted", "Deposit Paid", "Allocated", "Shipped"], [
    ["customer", "Customer", "text", true],
    ["sku", "Product / SKU", "text", true],
    ["deposit_aed", "Deposit (AED)", "currency_aed", false],
  ]),
  tpl("exchange_tracker", "Size & Item Exchanges", "Coordinate swap shipments before releasing replacement stock.", "E-commerce & Retail", "layers", ["ecommerce"], ["Requested", "Reversed", "Dispatched", "Done"], [
    ["order_ref", "Order ID", "text", true],
    ["swap_sku", "Requested SKU", "text", true],
    ["pickup_date", "Pickup Date", "date", false],
  ]),

  // ── 5. Real Estate & Property (9) ──────────────────────────────────────
  tpl("unit_inventory", "Unit Inventory", "Track available apartments, villas, permits, and prices.", "Real Estate & Property", "building", ["real_estate"], ["Available", "Reserved", "Under Offer", "Sold / Leased"], [
    ["unit_ref", "Unit / Tower", "text", true],
    ["permit_no", "Trakheesi Permit", "text", false],
    ["price_aed", "Price (AED)", "currency_aed", false],
    ["unit_type", "Type", "select", ["Studio", "1BR", "2BR", "3BR+", "Villa"], true],
  ]),
  tpl("property_viewings", "Property Viewings", "Coordinate buyer visits, keys, and post-viewing feedback.", "Real Estate & Property", "clipboard_check", ["real_estate"], ["Scheduled", "Confirmed", "Completed", "No-Show"], [
    ["buyer_name", "Buyer / Tenant", "text", true],
    ["property", "Property", "text", true],
    ["viewing_date", "Viewing Date", "date", false],
    ["interest", "Interest", "select", ["Hot", "Warm", "Cold"], true],
  ]),
  tpl("snagging_checklist", "Handover & Snagging", "Log unit inspection defects before key handover.", "Real Estate & Property", "clipboard_check", ["real_estate"], ["Open", "Assigned", "Fixed", "Verified"], [
    ["unit_no", "Unit No.", "text", true],
    ["defect", "Defect Area", "select", ["MEP / AC", "Plumbing", "Painting", "Joinery", "Electrical"], true],
    ["cost_aed", "Est. Cost (AED)", "currency_aed", false],
  ]),
  tpl("ejari_renewals", "Ejari & Lease Renewals", "Track tenancy expiries and 90-day renewal notices.", "Real Estate & Property", "file_text", ["real_estate"], ["Notice Due", "Sent", "Renewed", "Vacating"], [
    ["tenant_name", "Tenant", "text", true],
    ["unit_no", "Unit / Building", "text", true],
    ["rent_aed", "Annual Rent (AED)", "currency_aed", false],
    ["expiry_date", "Lease Expiry", "date", false],
  ]),
  tpl("landlord_contracts", "Landlord Mandates", "Track Form A listings, exclusive terms, and expiry dates.", "Real Estate & Property", "file_text", ["real_estate"], ["Draft", "Signed", "Expiring", "Closed"], [
    ["landlord", "Landlord", "text", true],
    ["property", "Property", "text", true],
    ["exclusive", "Exclusive Mandate", "boolean", false],
    ["expiry_date", "Expiry", "date", false],
  ]),
  tpl("commission_splits", "Broker Commission Splits", "Calculate agency, agent, and referral splits per deal.", "Real Estate & Property", "briefcase", ["real_estate"], ["Pending DLD", "Invoiced", "Received", "Split Paid"], [
    ["deal_ref", "Deal / Unit", "text", true],
    ["agent_name", "Agent", "text", true],
    ["gross_aed", "Gross Comm (AED)", "currency_aed", false],
  ]),
  tpl("maintenance_requests", "Property Maintenance", "Track tenant repair tickets and contractor sign-off.", "Real Estate & Property", "clipboard_check", ["real_estate", "auto_field_services"], ["Logged", "Dispatched", "In Repair", "Completed"], [
    ["unit_no", "Unit", "text", true],
    ["trade", "Trade", "select", ["AC", "Plumbing", "Electrical", "Appliance"], true],
    ["cost_aed", "Cost (AED)", "currency_aed", false],
  ]),
  tpl("developer_launches", "Off-Plan Launches", "Track EOIs, unit allocations, and developer milestones.", "Real Estate & Property", "building", ["real_estate"], ["EOI Open", "Allocated", "SPA Signed", "Closed"], [
    ["project", "Project Name", "text", true],
    ["developer", "Developer", "text", true],
    ["eoi_aed", "EOI Amount (AED)", "currency_aed", false],
  ]),
  tpl("pdc_cheques", "PDC Cheque Tracker", "Track post-dated rent cheques, due dates, and bounces.", "Real Estate & Property", "file_text", ["real_estate", "finance_legal"], ["Upcoming", "Deposited", "Cleared", "Bounced"], [
    ["tenant_name", "Tenant / Payer", "text", true],
    ["cheque_no", "Cheque No.", "text", true],
    ["amount_aed", "Amount (AED)", "currency_aed", false],
    ["due_date", "Due Date", "date", false],
  ]),

  // ── 6. Logistics & Fleet (9) ───────────────────────────────────────────
  tpl("mulkiya_renewals", "Mulkiya & Insurance", "Track vehicle registrations, RTA tests, and policy renewals.", "Logistics & Fleet", "shield_alert", ["logistics", "fleet", "auto_field_services"], ["Active", "Due 30d", "Testing", "Renewed"], [
    ["plate_no", "Plate No.", "text", true],
    ["vehicle", "Vehicle Model", "text", true],
    ["expiry_date", "Expiry Date", "date", false],
  ]),
  tpl("driver_compliance", "Driver Compliance", "Monitor licenses, visas, Emirates IDs, and medical checks.", "Logistics & Fleet", "clipboard_check", ["logistics", "fleet"], ["Compliant", "Expiring", "Pending Docs", "Suspended"], [
    ["driver_name", "Driver Name", "text", true],
    ["doc_type", "Document", "select", ["Visa", "Driving License", "Emirates ID", "Permit"], true],
    ["expiry_date", "Expiry Date", "date", false],
  ]),
  tpl("fuel_salik_log", "Fuel & Salik Log", "Monitor vehicle fuel spend, tolls, and cost per trip.", "Logistics & Fleet", "activity", ["logistics", "fleet"], ["Logged", "Reviewed", "Approved", "Flagged"], [
    ["plate_no", "Plate No.", "text", true],
    ["cost_aed", "Amount (AED)", "currency_aed", false],
    ["log_date", "Date", "date", false],
  ]),
  tpl("customs_clearance", "Customs & Mirsal 2", "Track declarations, HS codes, duties, and port holds.", "Logistics & Fleet", "file_text", ["logistics", "fleet"], ["Pending Docs", "Declared", "Hold / Inspect", "Cleared"], [
    ["bl_ref", "B/L or AWB", "text", true],
    ["hs_code", "HS Code", "text", false],
    ["duty_aed", "Duty (AED)", "currency_aed", false],
    ["eta_date", "ETA", "date", false],
  ]),
  tpl("shipment_exceptions", "Shipment Exceptions", "Track port delays, demurrage risks, and reroutes.", "Logistics & Fleet", "shield_alert", ["logistics", "fleet"], ["Flagged", "Escalated", "Rerouted", "Resolved"], [
    ["shipment_ref", "Shipment Ref", "text", true],
    ["issue", "Exception", "select", ["Port Delay", "Customs Hold", "Damage", "Missed Cut-off"], true],
    ["exposure_aed", "Demurrage Risk (AED)", "currency_aed", false],
  ]),
  tpl("carrier_contracts", "Carrier Rate Cards", "Store lane agreements with shipping lines and hauliers.", "Logistics & Fleet", "briefcase", ["logistics", "fleet"], ["Draft", "Active", "Expiring", "Archived"], [
    ["carrier", "Carrier", "text", true],
    ["lane", "Trade Lane", "text", true],
    ["valid_until", "Valid Until", "date", false],
  ]),
  tpl("warehouse_audits", "Warehouse Inspections", "Cycle counts, safety checks, and pallet variance logs.", "Logistics & Fleet", "package", ["logistics", "fleet", "ecommerce"], ["Scheduled", "In Progress", "Variance Found", "Signed Off"], [
    ["warehouse", "Site / Bay", "text", true],
    ["audit_date", "Audit Date", "date", false],
    ["variance_qty", "Variance Qty", "number", false],
  ]),
  tpl("fleet_maintenance", "Preventive Maintenance", "Schedule oil changes, tires, and brake services by date.", "Logistics & Fleet", "clipboard_check", ["logistics", "fleet", "auto_field_services"], ["Scheduled", "In Shop", "Waiting Parts", "Back on Road"], [
    ["plate_no", "Plate No.", "text", true],
    ["service", "Service Type", "text", true],
    ["cost_aed", "Est. Cost (AED)", "currency_aed", false],
    ["service_date", "Due Date", "date", false],
  ]),
  tpl("pod_tracker", "POD & Delivery Proofs", "Verify signed proofs of delivery before final invoicing.", "Logistics & Fleet", "file_text", ["logistics", "fleet", "ecommerce"], ["Pending POD", "Uploaded", "Verified", "Invoiced"], [
    ["load_ref", "Trip / Load Ref", "text", true],
    ["customer", "Customer", "text", true],
    ["delivery_date", "Delivered Date", "date", false],
  ]),

  // ── 7. Oil, Gas & Industrial (9) ───────────────────────────────────────
  tpl("hse_incidents", "HSE Incident Log", "Record near-misses, incidents, investigations, and CAPAs.", "Oil, Gas & Industrial", "shield_alert", ["oil_gas"], ["Reported", "Investigating", "CAPA Open", "Closed"], [
    ["site_name", "Site / Asset", "text", true],
    ["severity", "Severity", "select", ["low", "medium", "high", "critical"], true],
    ["incident_date", "Date", "date", false],
  ]),
  tpl("permit_to_work", "Permit to Work (PTW)", "Approve hot work, confined space, and lifting permits.", "Oil, Gas & Industrial", "clipboard_check", ["oil_gas"], ["Requested", "Safety Review", "Active", "Closed"], [
    ["permit_no", "Permit No.", "text", true],
    ["work_type", "Work Type", "select", ["Hot Work", "Confined Space", "Lifting", "Electrical"], true],
    ["valid_date", "Valid Date", "date", false],
  ]),
  tpl("valve_calibration", "API / DNV Calibrations", "Track valve, gauge, and tool certification renewals.", "Oil, Gas & Industrial", "activity", ["oil_gas"], ["Certified", "Due 60d", "In Lab", "Renewed"], [
    ["asset_id", "Asset Serial", "text", true],
    ["standard", "Standard", "select", ["API 6D", "DNV", "ISO 9001", "ASME"], true],
    ["expiry_date", "Cert Expiry", "date", false],
  ]),
  tpl("icv_vendors", "ICV & Vendor Pre-Qual", "Manage supplier ICV scores and ADNOC qualification docs.", "Oil, Gas & Industrial", "briefcase", ["oil_gas"], ["Submitted", "Under Review", "Approved", "Expired"], [
    ["vendor", "Vendor Name", "text", true],
    ["icv_score", "ICV Score (%)", "number", false],
    ["expiry_date", "Cert Expiry", "date", false],
  ]),
  tpl("rig_inspections", "Rig & Site Inspections", "Track scheduled field inspections and punch-list items.", "Oil, Gas & Industrial", "clipboard_check", ["oil_gas"], ["Scheduled", "Inspected", "Action Open", "Cleared"], [
    ["site", "Rig / Site", "text", true],
    ["inspector", "Inspector", "text", true],
    ["check_date", "Inspection Date", "date", false],
  ]),
  tpl("equipment_rentals", "Heavy Equipment Rentals", "Track mobilization, day rates, and off-hire dates.", "Oil, Gas & Industrial", "package", ["oil_gas", "auto_field_services"], ["Quoted", "Mobilized", "On Hire", "Off-Hired"], [
    ["equipment", "Equipment", "text", true],
    ["client", "Client / Site", "text", true],
    ["rate_aed", "Monthly Rate (AED)", "currency_aed", false],
    ["offhire_date", "Return Date", "date", false],
  ]),
  tpl("subcontractor_prequal", "Subcontractor Tracker", "Approve HSE certificates, insurance, and MSAs.", "Oil, Gas & Industrial", "building", ["oil_gas"], ["Invited", "Docs Review", "Approved", "Hold"], [
    ["company", "Subcontractor", "text", true],
    ["scope", "Trade / Scope", "text", true],
    ["msa_signed", "MSA Signed", "boolean", false],
  ]),
  tpl("spare_parts_req", "Industrial Spare Requests", "Manage site material requisitions and lead times.", "Oil, Gas & Industrial", "package", ["oil_gas", "auto_field_services"], ["Requested", "Sourcing", "Ordered", "Delivered"], [
    ["part_no", "Part Number", "text", true],
    ["qty", "Quantity", "number", false],
    ["cost_aed", "Est. Cost (AED)", "currency_aed", false],
  ]),
  tpl("safety_drills", "Safety Drills & Toolbox", "Log emergency drills, attendance, and follow-up actions.", "Oil, Gas & Industrial", "activity", ["oil_gas"], ["Planned", "Completed", "Reviewing", "Signed Off"], [
    ["drill_topic", "Drill Topic", "text", true],
    ["site", "Location", "text", true],
    ["drill_date", "Drill Date", "date", false],
  ]),

  // ── 8. Education & Training (9) ────────────────────────────────────────
  tpl("batch_roster", "Batch & Cohort Roster", "Manage seats filled, instructors, and start dates.", "Education & Training", "clipboard_check", ["education"], ["Enrolling", "Full", "Running", "Completed"], [
    ["batch_name", "Batch Name", "text", true],
    ["instructor", "Trainer", "text", false],
    ["seats", "Seats Filled", "number", false],
    ["start_date", "Start Date", "date", false],
  ]),
  tpl("fee_installments", "Fee Installments", "Track Tabby/Tamara plans, due dates, and balances.", "Education & Training", "file_text", ["education"], ["Upcoming", "Due", "Overdue", "Paid"], [
    ["student_name", "Student", "text", true],
    ["amount_aed", "Installment (AED)", "currency_aed", false],
    ["due_date", "Due Date", "date", false],
    ["method", "Plan", "select", ["Full", "Tabby", "Tamara", "Corporate"], true],
  ]),
  tpl("trainer_schedule", "Trainer Assignments", "Assign trainers to sessions and track availability.", "Education & Training", "briefcase", ["education"], ["Tentative", "Confirmed", "Completed", "Cancelled"], [
    ["trainer", "Trainer", "text", true],
    ["course", "Course", "text", true],
    ["session_date", "Session Date", "date", false],
  ]),
  tpl("attendance_alerts", "Attendance Exceptions", "Follow up with absent students to prevent dropouts.", "Education & Training", "activity", ["education"], ["Absent", "Contacted", "Resumed", "Dropped"], [
    ["student_name", "Student", "text", true],
    ["batch", "Batch", "text", true],
    ["missed_count", "Sessions Missed", "number", false],
  ]),
  tpl("cert_issuance", "Certificate Issuance", "Verify completion criteria and release KHDA/course certs.", "Education & Training", "file_text", ["education"], ["Pending Check", "Approved", "Issued", "Delivered"], [
    ["student_name", "Student", "text", true],
    ["program", "Program", "text", true],
    ["issue_date", "Issue Date", "date", false],
  ]),
  tpl("corporate_cohorts", "Corporate Training Deals", "Track company-sponsored cohorts and LPO approvals.", "Education & Training", "building", ["education", "saas_agency"], ["Proposal", "LPO Pending", "Confirmed", "Invoiced"], [
    ["company", "Company", "text", true],
    ["headcount", "Learners", "number", false],
    ["value_aed", "Contract (AED)", "currency_aed", false],
  ]),
  tpl("trial_classes", "Trial Class Bookings", "Track free demo classes and conversion to paid seats.", "Education & Training", "clipboard_check", ["education"], ["Booked", "Attended", "Enrolled", "No-Show"], [
    ["prospect", "Student / Parent", "text", true],
    ["course", "Course", "text", true],
    ["trial_date", "Trial Date", "date", false],
  ]),
  tpl("edu_refunds", "Deferrals & Refunds", "Manage seat deferral requests and fee adjustments.", "Education & Training", "shield_alert", ["education"], ["Requested", "Reviewing", "Approved", "Processed"], [
    ["student_name", "Student", "text", true],
    ["action", "Type", "select", ["Deferral", "Transfer", "Refund"], true],
    ["amount_aed", "Amount (AED)", "currency_aed", false],
  ]),
  tpl("scholarships", "Scholarship Applications", "Score financial aid and merit applicants transparently.", "Education & Training", "file_text", ["education"], ["Applied", "Shortlisted", "Awarded", "Declined"], [
    ["applicant", "Applicant", "text", true],
    ["program", "Program", "text", true],
    ["grant_aed", "Grant (AED)", "currency_aed", false],
  ]),

  // ── 9. Hospitality & Travel (9) ────────────────────────────────────────
  tpl("group_inquiries", "Group & MICE Inquiries", "Manage corporate groups, room counts, and RFP dates.", "Hospitality & Travel", "building", ["hospitality"], ["Inquiry", "Proposal Sent", "Negotiating", "Confirmed"], [
    ["group_name", "Group / Company", "text", true],
    ["pax", "Guests / Pax", "number", false],
    ["value_aed", "Est. Value (AED)", "currency_aed", false],
    ["event_date", "Event Date", "date", false],
  ]),
  tpl("visa_applications", "Visa & Passport Queue", "Track UAE/Schengen visa docs, submissions, and approvals.", "Hospitality & Travel", "file_text", ["hospitality"], ["Docs Pending", "Submitted", "Approved", "Rejected"], [
    ["traveler", "Traveler Name", "text", true],
    ["visa_type", "Visa Type", "select", ["UAE Tourist", "Schengen", "UK", "US", "Transit"], true],
    ["travel_date", "Travel Date", "date", false],
  ]),
  tpl("room_blocks", "Room Block Allocation", "Track contracted hotel inventory and release dates.", "Hospitality & Travel", "building", ["hospitality"], ["Hold", "Contracted", "Released", "Sold Out"], [
    ["hotel", "Hotel", "text", true],
    ["rooms", "Rooms Held", "number", false],
    ["cutoff_date", "Release Date", "date", false],
  ]),
  tpl("event_run_of_show", "Event Run-of-Show", "Coordinate AV, setup, cues, and client sign-off.", "Hospitality & Travel", "clipboard_check", ["hospitality"], ["Draft", "Ready", "Live", "Wrapped"], [
    ["event_name", "Event Name", "text", true],
    ["venue", "Venue", "text", true],
    ["event_date", "Date", "date", false],
  ]),
  tpl("catering_orders", "Catering & F&B Orders", "Track dietary flags, covers, and kitchen prep status.", "Hospitality & Travel", "package", ["hospitality"], ["Quoted", "Deposit Paid", "In Prep", "Served"], [
    ["client", "Client", "text", true],
    ["covers", "Covers", "number", false],
    ["value_aed", "Amount (AED)", "currency_aed", false],
    ["service_date", "Event Date", "date", false],
  ]),
  tpl("vip_amenities", "VIP Amenity Prep", "Coordinate room setups, flowers, and welcome notes.", "Hospitality & Travel", "activity", ["hospitality"], ["Requested", "Preparing", "Placed", "Verified"], [
    ["guest", "Guest Name", "text", true],
    ["room_no", "Room / Villa", "text", true],
    ["arrival_date", "Arrival", "date", false],
  ]),
  tpl("excursion_bookings", "Tours & Excursions", "Manage desert safaris, yacht charters, and pickup times.", "Hospitality & Travel", "clipboard_check", ["hospitality"], ["Inquiry", "Booked", "Confirmed", "Completed"], [
    ["guest", "Guest", "text", true],
    ["activity", "Tour / Activity", "text", true],
    ["tour_date", "Date", "date", false],
    ["price_aed", "Total (AED)", "currency_aed", false],
  ]),
  tpl("guest_issues", "Guest Service Recovery", "Resolve in-stay issues quickly before checkout reviews.", "Hospitality & Travel", "shield_alert", ["hospitality"], ["Reported", "In Progress", "Recovered", "Closed"], [
    ["guest", "Guest", "text", true],
    ["room_no", "Room / Ref", "text", true],
    ["comp_aed", "Comp Value (AED)", "currency_aed", false],
  ]),
  tpl("airport_transfers", "Airport Transfers", "Schedule chauffeur pickups, flight numbers, and staging.", "Hospitality & Travel", "package", ["hospitality", "logistics"], ["Scheduled", "Driver Assigned", "Picked Up", "Dropped"], [
    ["guest", "Guest", "text", true],
    ["flight_no", "Flight No.", "text", true],
    ["pickup_date", "Date", "date", false],
  ]),

  // ── 10. Auto & Field Services (9) ──────────────────────────────────────
  tpl("test_drive_log", "Test Drive Bookings", "Track showroom test drives, licenses, and sales follow-up.", "Auto & Field Services", "clipboard_check", ["auto_field_services"], ["Booked", "Checked In", "Completed", "No-Show"], [
    ["customer", "Customer", "text", true],
    ["vehicle", "Vehicle Model", "text", true],
    ["slot_date", "Test Drive Date", "date", false],
  ]),
  tpl("trade_in_appraisals", "Trade-in Appraisals", "Document vehicle condition, VIN, and valuation offers.", "Auto & Field Services", "file_text", ["auto_field_services"], ["Pending Inspect", "Appraised", "Offered", "Accepted"], [
    ["owner_name", "Owner", "text", true],
    ["vin", "VIN / Plate", "text", true],
    ["offer_aed", "Offer (AED)", "currency_aed", false],
  ]),
  tpl("warranty_claims", "Warranty Claims", "Submit and track manufacturer parts and labor approvals.", "Auto & Field Services", "shield_alert", ["auto_field_services"], ["Logged", "Submitted", "Approved", "Settled"], [
    ["asset", "VIN / Serial", "text", true],
    ["claim_aed", "Claim (AED)", "currency_aed", false],
    ["claim_date", "Filed Date", "date", false],
  ]),
  tpl("auto_parts_orders", "Spare Parts Orders", "Track workshop parts backorders and vendor ETAs.", "Auto & Field Services", "package", ["auto_field_services"], ["Requested", "Ordered", "Arrived", "Fitted"], [
    ["part_name", "Part / SKU", "text", true],
    ["job_ref", "Job Card No.", "text", true],
    ["cost_aed", "Cost (AED)", "currency_aed", false],
  ]),
  tpl("tech_timesheets", "Technician Job Hours", "Log billable hours per site visit and technician.", "Auto & Field Services", "activity", ["auto_field_services"], ["Logged", "Submitted", "Approved", "Invoiced"], [
    ["tech_name", "Technician", "text", true],
    ["job_ref", "Job Ref", "text", true],
    ["hours", "Hours", "number", false],
    ["work_date", "Date", "date", false],
  ]),
  tpl("site_inspections", "Site Survey Reports", "Track pre-installation HVAC, solar, or fit-out surveys.", "Auto & Field Services", "building", ["auto_field_services", "real_estate"], ["Scheduled", "Surveyed", "Quoted", "Closed"], [
    ["site", "Site / Address", "text", true],
    ["surveyor", "Engineer", "text", true],
    ["survey_date", "Date", "date", false],
  ]),
  tpl("breakdown_dispatch", "Emergency Callouts", "Dispatch technicians fast to urgent SLA breakdowns.", "Auto & Field Services", "shield_alert", ["auto_field_services", "fleet"], ["Reported", "Dispatched", "On Site", "Resolved"], [
    ["location", "Site / Location", "text", true],
    ["severity", "Priority", "select", ["high", "critical"], true],
    ["tech", "Assigned Tech", "text", false],
  ]),
  tpl("vehicle_leasing", "Long-Term Leases", "Track rental agreements, deposits, and Salik settlements.", "Auto & Field Services", "file_text", ["auto_field_services", "fleet"], ["Active", "Renewal Due", "Returning", "Closed"], [
    ["lessee", "Client", "text", true],
    ["plate_no", "Plate No.", "text", true],
    ["monthly_aed", "Monthly (AED)", "currency_aed", false],
    ["end_date", "Lease End", "date", false],
  ]),
  tpl("pm_calls", "Annual Service Reminders", "Schedule preventive AC, pest, or mechanical visits.", "Auto & Field Services", "clipboard_check", ["auto_field_services"], ["Due", "Contacted", "Scheduled", "Completed"], [
    ["client", "Client / Villa", "text", true],
    ["contract_no", "AMC Contract", "text", false],
    ["visit_date", "Visit Date", "date", false],
  ]),

  // ── 11. Finance, Legal & Insurance (9) ─────────────────────────────────
  tpl("policy_claims", "Insurance Policy Claims", "Track FNOL submissions, adjusters, and settlements.", "Finance, Legal & Insurance", "file_text", ["finance_legal"], ["Opened", "Adjuster Review", "Approved", "Settled"], [
    ["policy_no", "Policy No.", "text", true],
    ["client", "Policyholder", "text", true],
    ["claim_aed", "Claim (AED)", "currency_aed", false],
  ]),
  tpl("aml_alerts", "AML & Screening Alerts", "Document enhanced due diligence and escalation reviews.", "Finance, Legal & Insurance", "shield_alert", ["finance_legal"], ["Flagged", "EDD Review", "Cleared", "Escalated"], [
    ["entity", "Client / Entity", "text", true],
    ["severity", "Risk Level", "select", ["medium", "high", "critical"], true],
    ["review_date", "Review Date", "date", false],
  ]),
  tpl("case_matters", "Legal Case Matters", "Track active matters, lead counsel, and status updates.", "Finance, Legal & Insurance", "briefcase", ["finance_legal"], ["Intake", "Active", "Discovery", "Closed"], [
    ["matter_no", "Matter No.", "text", true],
    ["client", "Client", "text", true],
    ["counsel", "Lead Lawyer", "text", false],
  ]),
  tpl("filing_deadlines", "Court & Filing Deadlines", "Never miss statutory filings, hearings, or renewals.", "Finance, Legal & Insurance", "clipboard_check", ["finance_legal"], ["Upcoming", "Drafting", "Filed", "Completed"], [
    ["reference", "Matter / Ref", "text", true],
    ["authority", "Court / Authority", "text", true],
    ["due_date", "Deadline", "date", false],
  ]),
  tpl("retainer_invoices", "Retainer Billing", "Monitor trust balances, invoices, and overdue retainers.", "Finance, Legal & Insurance", "file_text", ["finance_legal", "saas_agency"], ["Draft", "Sent", "Overdue", "Paid"], [
    ["client", "Client", "text", true],
    ["amount_aed", "Amount (AED)", "currency_aed", false],
    ["due_date", "Due Date", "date", false],
  ]),
  tpl("vendor_dd", "Vendor Due Diligence", "Screen new suppliers for licenses, UBO, and sanctions.", "Finance, Legal & Insurance", "shield_alert", ["finance_legal", "oil_gas"], ["Pending Docs", "In Review", "Approved", "Rejected"], [
    ["vendor", "Vendor", "text", true],
    ["license_no", "Trade License", "text", false],
    ["expiry_date", "Expiry", "date", false],
  ]),
  tpl("board_resolutions", "Board Resolutions", "Track corporate approvals, signatures, and notarization.", "Finance, Legal & Insurance", "file_text", ["finance_legal"], ["Drafted", "Circulated", "Signed", "Filed"], [
    ["entity", "Entity", "text", true],
    ["subject", "Resolution", "text", true],
    ["meeting_date", "Date", "date", false],
  ]),
  tpl("audit_findings", "Internal Audit Findings", "Assign remediation owners and verify audit closures.", "Finance, Legal & Insurance", "clipboard_check", ["finance_legal", "oil_gas", "healthcare"], ["Open", "Remediating", "Retest", "Closed"], [
    ["finding", "Finding Title", "text", true],
    ["severity", "Severity", "select", ["low", "medium", "high", "critical"], true],
    ["due_date", "Target Closure", "date", false],
  ]),
  tpl("tax_filing_checklist", "VAT & Tax Filing Log", "Track quarterly FTA VAT or GST returns and payments.", "Finance, Legal & Insurance", "file_text", ["finance_legal", "ecommerce", "saas_agency", "logistics"], ["Collecting", "Prepared", "Filed", "Paid"], [
    ["period", "Tax Period", "text", true],
    ["tax_aed", "Tax Payable (AED)", "currency_aed", false],
    ["due_date", "Filing Deadline", "date", false],
  ]),

  // ── 12. Operations & HR (9) ────────────────────────────────────────────
  tpl("employee_onboarding", "Employee Onboarding", "Track offer letters, visas, laptops, and induction.", "Operations & HR", "clipboard_check", ["healthcare", "saas_agency", "ecommerce", "real_estate", "logistics"], ["Offer Signed", "Visa / Docs", "Setup", "Active"], [
    ["employee", "New Hire", "text", true],
    ["department", "Department", "text", true],
    ["start_date", "Start Date", "date", false],
  ]),
  tpl("leave_requests", "Leave Requests", "Approve annual, sick, and emergency leave balances.", "Operations & HR", "activity", ["healthcare", "saas_agency", "education", "hospitality"], ["Requested", "Review", "Approved", "Declined"], [
    ["employee", "Employee", "text", true],
    ["leave_type", "Type", "select", ["Annual", "Sick", "Emergency", "Unpaid"], true],
    ["start_date", "Start Date", "date", false],
  ]),
  tpl("asset_register", "Company Asset Register", "Track laptops, phones, access cards, and custodians.", "Operations & HR", "package", ["saas_agency", "healthcare", "education", "logistics"], ["Available", "Assigned", "In Repair", "Retired"], [
    ["asset_tag", "Asset Tag", "text", true],
    ["holder", "Assigned To", "text", false],
    ["value_aed", "Value (AED)", "currency_aed", false],
  ]),
  tpl("vendor_contracts", "Vendor Contracts", "Track software, facility, and agency renewal dates.", "Operations & HR", "file_text", ["saas_agency", "healthcare", "ecommerce", "hospitality"], ["Draft", "Active", "Renewing", "Cancelled"], [
    ["vendor", "Vendor", "text", true],
    ["annual_aed", "Annual Cost (AED)", "currency_aed", false],
    ["renewal_date", "Renewal Date", "date", false],
  ]),
  tpl("it_helpdesk", "Internal IT Helpdesk", "Track access requests, bugs, and hardware tickets.", "Operations & HR", "clipboard_check", ["saas_agency", "finance_legal", "healthcare"], ["Open", "Assigned", "In Progress", "Closed"], [
    ["requester", "Requester", "text", true],
    ["category", "Category", "select", ["Access", "Hardware", "Software", "Network"], true],
    ["priority", "Priority", "select", ["Low", "Medium", "High"], true],
  ]),
  tpl("meeting_actions", "Meeting Action Tracker", "Capture decisions, owners, and due dates across teams.", "Operations & HR", "layers", ["saas_agency", "real_estate", "oil_gas", "education"], ["Open", "In Progress", "Blocked", "Done"], [
    ["action_item", "Action Item", "text", true],
    ["owner", "Owner", "text", true],
    ["due_date", "Due Date", "date", false],
  ]),
  tpl("expense_approvals", "Expense Approvals", "Review team reimbursements, receipts, and payouts.", "Operations & HR", "file_text", ["saas_agency", "hospitality", "auto_field_services", "oil_gas"], ["Submitted", "Manager Review", "Approved", "Reimbursed"], [
    ["employee", "Submitted By", "text", true],
    ["category", "Category", "select", ["Travel", "Software", "Meals", "Supplies"], true],
    ["amount_aed", "Amount (AED)", "currency_aed", false],
  ]),
  tpl("content_calendar", "Content Calendar", "Plan social reels, ads, blogs, and approvals.", "Operations & HR", "activity", ["ecommerce", "real_estate", "hospitality", "healthcare", "education"], ["Idea", "Drafting", "Review", "Published"], [
    ["topic", "Title / Hook", "text", true],
    ["channel", "Channel", "select", ["Instagram", "TikTok", "LinkedIn", "WhatsApp"], true],
    ["publish_date", "Publish Date", "date", false],
  ]),
  tpl("okr_checkins", "Team OKR Check-ins", "Track quarterly goals, progress scores, and risks.", "Operations & HR", "activity", ["saas_agency", "ecommerce", "finance_legal"], ["On Track", "At Risk", "Behind", "Achieved"], [
    ["objective", "Objective", "text", true],
    ["owner", "Owner", "text", true],
    ["progress_pct", "Progress (%)", "number", false],
  ]),
];

/** Builds a tenant-scoped valid snake_case slug (max 41 chars) so tenants never collide. */
export function buildTenantTemplateSlug(
  tenantId: string | undefined,
  templateSlug: string
): string {
  const tidHex = (tenantId ?? "local")
    .replace(/[^a-zA-Z0-9]/g, "")
    .toLowerCase()
    .slice(0, 6)
    .padEnd(5, "0");
  const clean = templateSlug
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/^_+|_+$/g, "");
  return `t_${tidHex}_${clean}`.slice(0, 41).replace(/_+$/, "");
}

/** Converts a catalog entry into a strict v2.0 manifest accepted by POST /modules/manifests. */
export function toDynamicManifest(
  template: CatalogTemplate,
  tenantScopedSlug: string
): DynamicManifestV2 {
  return {
    schema_version: "2.0",
    module_slug: tenantScopedSlug,
    title: template.title,
    description: template.description,
    icon: template.icon,
    statuses: template.statuses,
    fields: template.fields,
    widgets: [
      { id: "kpi_total", type: "kpi_card", title: "Total Entries", metric: "count" },
      { id: "chart_status", type: "chart_bar", title: "Entries by Status", group_by: "status" },
      { id: "table_main", type: "data_table", title: template.title },
      { id: "board_main", type: "kanban_board", title: "Status Board" },
    ],
  };
}
