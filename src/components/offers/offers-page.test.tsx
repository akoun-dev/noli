import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { OffersPage } from "./offers-page";

/**
 * Régression /offres : la grille restait vide à l'écran alors que les 18 cards
 * étaient bien dans le DOM. Cause : tous les `motion.div` de la page partaient
 * de `initial={{ opacity: 0 }}` ; quand la boucle d'animation framer-motion ne
 * démarre pas (composants montés après le fetch), le contenu reste bloqué à
 * `opacity: 0` → invisible. Aucune autre page du projet n'anime l'opacité, ce
 * qui expliquait que le défaut n'apparaisse que sur /offres.
 *
 * Ces tests verrouillent les deux invariants :
 * 1. les cards s'affichent quand l'API répond (garde-fou anti-crash, comme le
 *    bug de catégorie nulle) ;
 * 2. aucun `initial` ne porte `opacity: 0` (le contenu ne doit jamais dépendre
 *    de JS pour être visible).
 */

function makeOffer(i: number) {
  return {
    id: String(i),
    name: "Économique",
    description: "Formule tout compris",
    priceMin: 18000 + i * 100,
    priceMax: 20700 + i * 100,
    coverageAmount: null,
    deductible: 0,
    contractType: "basic",
    features: ["Responsabilité Civile", "Assistance"],
    insurer: {
      id: `ins${i}`,
      name: "GNA Assurances",
      logoUrl: null,
      code: "GNA",
    },
    // Une offre sur deux sans catégorie : /api/offers fait une jointure LEFT.
    category: i % 2 === 0 ? null : { id: "c1", name: "Assurance Auto", icon: null },
    createdAt: "2026-01-01",
  };
}

function stubApi(offers: unknown[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(
        JSON.stringify({
          offers,
          categories: [{ id: "c1", name: "Assurance Auto", icon: null }],
          insurers: [{ id: "ins1", name: "GNA Assurances", logoUrl: null, code: "GNA" }],
          total: offers.length,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OffersPage", () => {
  it("affiche une card par offre, y compris sans catégorie", async () => {
    stubApi(Array.from({ length: 18 }, (_, i) => makeOffer(i + 1)));
    const { container } = render(<OffersPage />);
    await waitFor(() => {
      expect(screen.getAllByText("Demander un devis")).toHaveLength(18);
    });
    // Le compteur "18 offres trouvées" est découpé sur plusieurs nœuds.
    expect(container.textContent).toContain("18 offres trouvées");
  });

  it("affiche l'état vide quand l'API ne renvoie aucune offre", async () => {
    stubApi([]);
    render(<OffersPage />);
    await waitFor(() => {
      expect(screen.getByText("Aucune offre trouvée")).toBeTruthy();
    });
  });

  it("n'anime jamais l'opacité depuis 0 (le contenu doit être visible sans JS)", () => {
    const source = readFileSync(
      path.join(import.meta.dirname, "offers-page.tsx"),
      "utf8"
    );
    expect(source).not.toMatch(/initial=\{\{[^}]*opacity:\s*0/);
  });
});