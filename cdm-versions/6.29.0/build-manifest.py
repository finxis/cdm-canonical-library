#!/usr/bin/env python3
"""
build-manifest.py — generate the root manifest.json from per-product sidecars (schema v2).

Sidecars (cdm-product/2) are the hand-edited source of truth. The root manifest
(cdm-viewer-manifest/2) is GENERATED — edit sidecars, rebuild.

Usage:  python build-manifest.py [library-root]   (default: viewer-data)

Validation is WARN-not-fail during migration (empty name/description/family are
warnings, not errors) so the library builds while curation fields are filled in.
"""
import json, sys, os, glob, datetime

PRODUCT_CLASSES = ["Interest Rate","Credit","Equity","Foreign Exchange","Debt","Commodity","Financing"]
TAG_VOCAB = ["european","american","bermudan","cash-settled","physically-settled",
             "single-name","index","basket","tranche","cleared","bilateral","single-pair","quanto"]
LIFECYCLE_VOCAB = ["allocation","clearing","compression","exercise","expiry","increase",
                   "novation","partial-termination","reset","settlement","termination"]
FAMILIES = {
    "Interest Rate": ["Swaps","Cross-currency","Options & forwards","Inflation"],
    "Foreign Exchange": ["Spot & forwards","Options"],
    "Equity": ["Swaps","Options","Forwards","Listed"],
    "Credit": ["Single-name","Index","Basket","Tranche","Swaptions"],
}
LIBRARY_VERSION = "7.2-lib.1"
CDM_VERSION = "7.2.0"

def main():
    root = sys.argv[1] if len(sys.argv) > 1 else "viewer-data"
    if not os.path.isdir(root):
        print(f"error: library folder not found: {root}"); sys.exit(1)

    sidecars = [s for s in glob.glob(os.path.join(root,"**","*.manifest.json"), recursive=True)
                if os.path.basename(s) != "manifest.json"]
    products=[]; warns=[]; errors=[]; slugs_by_class={}
    for sp in sorted(sidecars):
        try: sc=json.load(open(sp, encoding="utf-8"))
        except Exception as e: errors.append(f"{sp}: invalid JSON — {e}"); continue
        pc=sc.get("productClass"); slug=sc.get("slug") or sc.get("subProduct")
        name=sc.get("name") or sc.get("label") or sc.get("subProduct")
        fam=sc.get("family")
        prov=sc.get("provenance","as-published")
        # ---- validation (warn during migration) ----
        if pc not in PRODUCT_CLASSES: errors.append(f"{sp}: productClass '{pc}' not in productClasses")
        if fam and pc in FAMILIES and fam not in FAMILIES[pc]: warns.append(f"{sp}: family '{fam}' not in families[{pc}]")
        for t in (sc.get("tags") or []):
            if t not in TAG_VOCAB: warns.append(f"{sp}: tag '{t}' not in tagVocabulary")
        for le in (sc.get("lifecycleEvents") or []):
            if le not in LIFECYCLE_VOCAB: warns.append(f"{sp}: lifecycle '{le}' not in lifecycleVocabulary")
        if prov not in ("as-published","corrected","original"): errors.append(f"{sp}: provenance '{prov}' invalid")
        if prov=="corrected" and not sc.get("provenanceNote"): warns.append(f"{sp}: corrected without provenanceNote")
        slugs_by_class.setdefault(pc,{})
        if slug in slugs_by_class[pc]: errors.append(f"{sp}: duplicate slug '{slug}' in {pc}")
        slugs_by_class[pc][slug]=sp
        if not sc.get("name"): warns.append(f"{sp}: name empty (using fallback)")
        if not sc.get("description"): warns.append(f"{sp}: description empty")
        can=sc.get("canonical")
        if can and not os.path.exists(os.path.join(root,can)): warns.append(f"{sp}: canonical missing on disk: {can}")

        products.append({
            "id": sc.get("id") or f'{(sc.get("source") or "cdm").lower()}:{slug}',
            "source": sc.get("source"), "version": sc.get("version"),
            "productClass": pc, "subProduct": sc.get("subProduct"),
            "name": name, "slug": slug, "family": fam,
            "description": sc.get("description",""),
            "provenance": prov, "derivedFrom": sc.get("derivedFrom"),
            "provenanceNote": sc.get("provenanceNote"),
            "taxonomy": sc.get("taxonomy"),
            "lifecycleEvents": sc.get("lifecycleEvents") or [],
            "tags": sc.get("tags") or [],
            "canonical": can, "spec": sc.get("spec"),
        })

    from collections import Counter
    byClass=Counter(p["productClass"] for p in products)
    byProv=Counter(p["provenance"] for p in products)
    manifest={
        "schema":"cdm-viewer-manifest/2",
        "note":"GENERATED from per-file *.manifest.json sidecars — do not hand-edit.",
        "generated":datetime.datetime.now().isoformat(timespec="seconds"),
        "libraryVersion":LIBRARY_VERSION,"cdmVersion":CDM_VERSION,
        "productClasses":PRODUCT_CLASSES,
        "sources":sorted({p["source"] for p in products if p["source"]}),
        "families":FAMILIES,
        "tagVocabulary":TAG_VOCAB,"lifecycleVocabulary":LIFECYCLE_VOCAB,
        "counts":{"total":len(products),"byClass":dict(byClass),"byProvenance":dict(byProv)},
        "products":products,
    }
    out=os.path.join(root,"manifest.json")
    json.dump(manifest, open(out,"w",encoding="utf-8"), indent=2)
    print(f"wrote {out} — {len(products)} products")
    print(f"  byClass: {dict(byClass)}")
    print(f"  byProvenance: {dict(byProv)}")
    if warns: print(f"\n  {len(warns)} warning(s) (non-fatal during migration):")
    for w in warns[:8]: print("   ⚠", w)
    if len(warns)>8: print(f"   … and {len(warns)-8} more")
    if errors:
        print(f"\n  {len(errors)} ERROR(s):")
        for e in errors: print("   ✗", e)
        sys.exit(2)

if __name__=="__main__": main()
