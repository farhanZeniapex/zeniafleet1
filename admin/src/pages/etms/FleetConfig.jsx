import React, { useState, useEffect } from "react";

/**
 * Fleet sizing & garage inventory UI.
 *
 * - Shows predefined capacities (4,6,7,8,12) with editable counts.
 * - Allows adding custom seat‑count entries (e.g. 5, 14, 20).
 * - Custom rows have a ✕ delete button. Built‑in rows can also be deleted if
 *   `allowDeleteBuiltIn` is set to true (default false) – useful when a user
 *   added a row by mistake.
 * - Emits the updated configuration via `onChange` – you can hook this up to
 *   your backend API.
 */
export default function FleetConfig({
  initial = [
    { seats: 4, label: "Sedan", count: 5 },
    { seats: 6, label: "SUV", count: 4 },
    { seats: 7, label: "SUV", count: 4 },
    { seats: 8, label: "MPV", count: 3 },
    { seats: 12, label: "Traveller", count: 2 },
  ],
  onChange,
  allowDeleteBuiltIn = false,
}) {
  const [caps, setCaps] = useState(
    initial.map((c) => ({ ...c, custom: false }))
  );

  // ---- Helpers -------------------------------------------------
  const recalcTotals = (list) => {
    const totalSeats = list.reduce((s, c) => s + c.seats * c.count, 0);
    const totalVehicles = list.reduce((v, c) => v + c.count, 0);
    return { totalSeats, totalVehicles };
  };

  const notify = (list) => {
    const totals = recalcTotals(list);
    if (typeof onChange === "function") onChange({ caps: list, totals });
  };

  const updateCap = (idx, field, value) => {
    const newList = caps.slice();
    newList[idx] = { ...newList[idx], [field]: value };
    setCaps(newList);
    notify(newList);
  };

  const addCustom = () => {
    setCaps((prev) => {
      const list = [...prev, { seats: 0, label: "Custom", count: 0, custom: true }];
      notify(list);
      return list;
    });
  };

  const deleteRow = (idx) => {
    setCaps((prev) => {
      const list = prev.filter((_, i) => i !== idx);
      notify(list);
      return list;
    });
  };
  // ------------------------------------------------------------

  useEffect(() => notify(caps), []);

  const { totalSeats, totalVehicles } = recalcTotals(caps);

  return (
    <div className="p-4 bg-gray-900 text-gray-100 rounded-lg w-full max-w-2xl">
      <h2 className="text-lg font-semibold mb-4">
        ⚡ Fleet Sizing & Garage Inventory Configuration
      </h2>

      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-gray-700">
            <th className="pb-2 text-left">Seats</th>
            <th className="pb-2 text-left">Type</th>
            <th className="pb-2 text-left">Active Cabs</th>
            <th className="pb-2 text-center">Delete</th>
          </tr>
        </thead>
        <tbody>
          {caps.map((c, i) => (
            <tr key={i} className="border-b border-gray-800 hover:bg-gray-800">
              <td className="py-2">
                <input
                  type="number"
                  min={1}
                  value={c.seats}
                  disabled={!c.custom && !allowDeleteBuiltIn}
                  onChange={(e) => updateCap(i, "seats", +e.target.value)}
                  className="bg-gray-800 text-white rounded w-16 p-1"
                />
              </td>
              <td className="py-2">{c.label}</td>
              <td className="py-2">
                <input
                  type="number"
                  min={0}
                  value={c.count}
                  onChange={(e) => updateCap(i, "count", +e.target.value)}
                  className="bg-gray-800 text-white rounded w-16 p-1"
                />
              </td>
              <td className="py-2 text-center">
                {(c.custom || allowDeleteBuiltIn) && (
                  <button
                    onClick={() => deleteRow(i)}
                    className="text-red-400 hover:text-red-200"
                    title="Delete row"
                  >
                    ✕
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-4 flex items-center justify-between">
        <button
          onClick={addCustom}
          className="px-3 py-1 bg-blue-600 rounded hover:bg-blue-500 text-sm"
        >
          + Add Custom Seater
        </button>
        <div className="text-sm">
          <span className="mr-4">
            <strong>Total Vehicles:</strong> {totalVehicles}
          </span>
          <span>
            <strong>Total Seats:</strong> {totalSeats}
          </span>
        </div>
      </div>
    </div>
  );
}
