import { clinicaPOST, clinicaGET } from "@/modules/privacidade/infrastructure/clinica-http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = clinicaPOST;
export const GET = clinicaGET;
