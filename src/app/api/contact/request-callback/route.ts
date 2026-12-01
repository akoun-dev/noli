import { db, mapRows } from "@/lib/db";
import { NextRequest, NextResponse } from "next/server";
import { sendCallbackConfirmation, isEmailConfigured } from "@/lib/email";
import { getClientIp, checkCallbackLimit, rateLimitResponse } from "@/lib/rate-limit";
import { requestCallbackSchema } from "@/lib/validation";

export async function POST(request: NextRequest) {
  try {
    // Route publique notifiant assureurs + admins et envoyant un email :
    // rate limit par IP pour bloquer spam / email bombing / inondation de notifs.
    const limited = rateLimitResponse(checkCallbackLimit(getClientIp(request)));
    if (limited) return limited;

    // Validation stricte (types, présence et bornes) avant notifications/email :
    // empêche l'injection de contenu arbitraire dans les notifications.
    const parsed = requestCallbackSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Numéro de téléphone et assureur requis" },
        { status: 400 }
      );
    }
    const { phone, preferredDate, preferredTime, insurerName, insurerId, personalInfo } = parsed.data;
    const preferredSlot = [preferredDate, preferredTime].filter(Boolean).join(" — ") || "Non spécifié";

    // Envoi d'email de confirmation au client (si email fourni) — SMTP principal, Resend en fallback
    if (personalInfo?.email && isEmailConfigured()) {
      sendCallbackConfirmation(
        personalInfo.email,
        insurerName,
        preferredSlot
      ).catch(err => console.error("[callback] Erreur email:", err));
    }

    // Notifier les comptes assureurs concernés
    if (insurerId) {
      const { data: insurerProfilesData } = await db
        .from("insurer_accounts")
        .select("profileId:profile_id")
        .eq("insurer_id", insurerId);
      const insurerProfiles = mapRows<{ profileId: string }>(insurerProfilesData || []);

      const clientName = personalInfo?.firstName || personalInfo?.lastName
        ? `${personalInfo.firstName || ""} ${personalInfo.lastName || ""}`.trim()
        : "Un client";

      const callbackData = JSON.stringify({
        phone,
        preferredDate: preferredDate || null,
        preferredTime: preferredTime || null,
        clientName,
        clientFirstName: personalInfo?.firstName || null,
        clientLastName: personalInfo?.lastName || null,
        clientEmail: personalInfo?.email || null,
        insurerName,
        insurerId,
      });

      for (const ip of insurerProfiles) {
        try {
          const { error: notifErr } = await db.from("notifications").insert({
            user_id: ip.profileId,
            type: "CALLBACK",
            title: "📞 Demande de rappel",
            message: `${clientName} — ${phone}${preferredSlot !== "Non spécifié" ? ` (${preferredSlot})` : ""}`,
            link: callbackData,
          });
          if (notifErr) throw notifErr;
        } catch (notifErr) {
          console.error("[callback] Erreur notification:", notifErr);
        }
      }

      // Notifier aussi les admins
      const { data: adminProfilesData } = await db
        .from("profiles")
        .select("id")
        .eq("role", "ADMIN")
        .eq("is_active", true);
      const adminProfiles = mapRows<{ id: string }>(adminProfilesData || []);
      for (const ap of adminProfiles) {
        try {
          const { error: notifErr } = await db.from("notifications").insert({
            user_id: ap.id,
            type: "CALLBACK",
            title: "📞 Demande de rappel",
            message: `${clientName} — ${phone}${preferredSlot !== "Non spécifié" ? ` (${preferredSlot})` : ""}`,
            link: callbackData,
          });
          if (notifErr) throw notifErr;
        } catch (notifErr) {
          console.error("[callback] Erreur notification admin:", notifErr);
        }
      }
    }

    console.log("[callback] Demande de rappel enregistrée pour", insurerName, "→", phone);

    return NextResponse.json({
      success: true,
      message: "Demande de rappel enregistrée",
    });
  } catch (error) {
    console.error("Erreur demande de rappel:", error);
    return NextResponse.json(
      { error: "Erreur lors de la demande de rappel" },
      { status: 500 }
    );
  }
}
