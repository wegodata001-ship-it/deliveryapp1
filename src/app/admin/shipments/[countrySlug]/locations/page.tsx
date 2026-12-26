import { requireRoutePermission } from "@/lib/route-access";
import { requireShipmentCountryFromSlug } from "@/lib/shipment-country-scope";
import { listZones } from "@/app/admin/shipments/service";
import {
  ALIAS_MAPPING_PAGE_SIZE,
  countAliasMappingRows,
  listAliasMappingRows,
  listDeliveryLocations,
} from "@/app/admin/shipments/location-service";
import { LocationsAdminClient } from "@/components/admin/shipments/LocationsAdminClient";
import { readLocationsAdminCache, writeLocationsAdminCache } from "@/lib/locations-admin-cache";
import "@/app/admin/shipments/shipments.css";

export const dynamic = "force-dynamic";

export default async function ShipmentLocationsPage({
  params,
}: {
  params: Promise<{ countrySlug: string }>;
}) {
  const [me, { countrySlug }] = await Promise.all([
    requireRoutePermission(["manage_shipments", "view_shipments"]),
    params,
  ]);
  const { workCountry } = requireShipmentCountryFromSlug(countrySlug);
  const cacheKey = `${workCountry}|first|${ALIAS_MAPPING_PAGE_SIZE}|${me.id}|${me.role}|${[...me.permissionKeys].sort().join(",")}`;
  const cached = readLocationsAdminCache<{
    initialMappings: Awaited<ReturnType<typeof listAliasMappingRows>>;
    mappingTotal: number;
    initialZones: Awaited<ReturnType<typeof listZones>>;
    initialLocations: Awaited<ReturnType<typeof listDeliveryLocations>>;
  }>(cacheKey);
  const [initialMappings, mappingTotal, initialZones, initialLocations] = cached
    ? [cached.initialMappings, cached.mappingTotal, cached.initialZones, cached.initialLocations]
    : await Promise.all([
        listAliasMappingRows(workCountry, { includeInactive: true, take: ALIAS_MAPPING_PAGE_SIZE }),
        countAliasMappingRows(workCountry, { includeInactive: true }),
        listZones(workCountry),
        listDeliveryLocations(workCountry, { includeInactive: true, includeAliases: false }),
      ]);
  if (!cached) {
    writeLocationsAdminCache(cacheKey, {
      initialMappings,
      mappingTotal,
      initialZones,
      initialLocations,
    });
  }

  return (
    <LocationsAdminClient
      initialMappings={initialMappings}
      initialMappingTotal={mappingTotal}
      initialZones={initialZones}
      initialLocations={initialLocations}
    />
  );
}
