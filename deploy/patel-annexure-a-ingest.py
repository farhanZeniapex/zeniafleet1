#!/usr/bin/env python3
"""Annexure-A of Pulpit Service Agreement PIL (WO PIL/HO/PULPIT/WO/1028/2026,
executed 29 Jun 2026) -> /rate-cards/ingest payload. Values transcribed 1:1
from the signed PDF. Usage: python3 patel-annexure-a-ingest.py <api-base> <email> <password> <client_id>"""
import json, sys, urllib.request

META = {
    "Gujarat":        ("GJ", "Home state · base",       1, "No border levy"),
    "Maharashtra":    ("MH", "Mumbai · Pune · Nagpur",  0, "Inter-state levy at actuals"),
    "Karnataka":      ("KA", "Bengaluru metro",         0, "Inter-state levy at actuals"),
    "Delhi NCR":      ("DL", "Delhi · Gurugram · Noida",0, "Inter-state levy at actuals"),
    "Hyderabad":      ("TS", "Telangana ops",           0, "Inter-state levy at actuals"),
    "Orissa":         ("OD", "Bhubaneswar · Cuttack",   0, "Inter-state levy at actuals"),
    "Punjab":         ("PB", "Chandigarh · Ludhiana",   0, "Inter-state levy at actuals"),
    "Tamil Nadu":     ("TN", "Chennai · Coimbatore",    0, "Inter-state levy at actuals"),
    "Rajasthan":      ("RJ", "Jaipur · Udaipur",        0, "Inter-state levy at actuals"),
    "Madhya Pradesh": ("MP", "Indore · Bhopal",         0, "Inter-state levy at actuals"),
    "Uttar Pradesh":  ("UP", "Lucknow · Kanpur",        0, "Inter-state levy at actuals"),
}
EX = {"Sedan": "Dzire · Etios", "SUV": "Ertiga · Marazzo", "Innova Crysta": "Innova · Crysta"}

# per state: {vehicle: (airport s1,s2,s3,xkm), (rental 8h,12h,xkm,xhr), (outst km,minkm,allow,night)}
A = {
 "Gujarat": {
  "Sedan":        ((1200,1400,1600,14),(2800,3200,14,150),(14,300,300,300)),
  "SUV":          ((2000,2500,3000,16),(3000,3600,15,150),(17,300,400,300)),
  "Innova Crysta":((2500,3000,3500,22),(4000,5000,24,200),(24,300,500,300))},
 "Maharashtra": {
  "Sedan":        ((1500,1750,2000,14),(3000,4000,14,250),(14,300,300,500)),
  "SUV":          ((2200,2500,3000,16),(3500,4500,15,250),(17,300,400,500)),
  "Innova Crysta":((2800,3300,4000,22),(4500,5500,24,300),(24,300,500,500))},
 "Karnataka": {
  "Sedan":        ((1800,2200,2500,14),(2800,4000,14,250),(14,300,300,500)),
  "SUV":          ((2500,2800,3000,16),(3500,4500,15,250),(17,300,400,500)),
  "Innova Crysta":((2800,3200,3500,22),(4000,5500,24,300),(24,300,500,500))},
 "Delhi NCR": {
  "Sedan":        ((1700,2200,2500,14),(2800,4000,14,250),(14,300,300,500)),
  "SUV":          ((2200,2500,3000,16),(3500,5000,15,250),(17,300,400,500)),
  "Innova Crysta":((2800,3200,3500,22),(4500,6000,24,300),(24,300,500,500))},
 "Hyderabad": {
  "Sedan":        ((2000,2500,3000,14),(3000,4600,14,250),(14,300,300,500)),
  "SUV":          ((2800,3300,3800,16),(4000,5500,15,300),(17,300,400,500)),
  "Innova Crysta":((3500,4000,4500,22),(5000,6800,24,350),(24,300,500,500))},
 "Orissa": {
  "Sedan":        ((1600,1800,2000,14),(2800,3600,14,250),(14,300,300,500)),
  "SUV":          ((2000,2500,3000,18),(3500,4500,18,250),(18,300,400,500)),
  "Innova Crysta":((2500,3000,3500,23),(4000,5000,23,300),(23,300,500,500))},
 "Punjab": {
  "Sedan":        ((2000,2500,3000,13),(2800,4200,13,250),(13,300,300,500)),
  "SUV":          ((2800,3200,3500,16),(3200,4600,16,250),(16,300,400,500)),
  "Innova Crysta":((3800,4200,4500,24),(4000,5500,24,300),(24,300,500,500))},
 "Tamil Nadu": {
  "Sedan":        ((1200,1500,1800,15),(3000,4000,15,250),(15,300,300,500)),
  "SUV":          ((2000,2500,3000,18),(4000,5000,18,250),(18,300,400,500)),
  "Innova Crysta":((3000,3800,4500,24),(4500,5500,24,300),(24,300,500,500))},
 "Rajasthan": {
  "Sedan":        ((1500,1750,2000,14),(3000,4000,14,250),(14,300,300,400)),
  "SUV":          ((2200,2500,3000,17),(3500,4500,17,250),(17,300,400,400)),
  "Innova Crysta":((3000,3500,4000,23),(5000,6000,23,300),(23,300,500,400))},
 "Madhya Pradesh": {
  "Sedan":        ((1200,1500,2000,13),(2500,3500,13,200),(13,300,300,500)),
  "SUV":          ((1500,2000,2500,16),(3000,4000,16,250),(16,300,400,500)),
  "Innova Crysta":((2000,2500,3000,23),(4000,5000,23,300),(23,300,500,500))},
 "Uttar Pradesh": {
  "Sedan":        ((1800,2100,2500,13),(3000,4000,13,250),(13,300,300,500)),
  "SUV":          ((2500,3000,3500,16),(3500,4500,16,250),(16,300,400,500)),
  "Innova Crysta":((3000,3500,4000,22),(5000,6000,22,300),(22,300,500,500))},
}

cells = []
for state, vehicles in A.items():
    code, region, home, levy = META[state]
    for veh, (ap, rn, os_) in vehicles.items():
        base = dict(state=state, state_code=code, region_label=region,
                    is_home_state=home, border_levy=levy,
                    vehicle_class=veh, vehicle_examples=EX[veh])
        cells.append({**base, "service": "airport",
                      "slab1": ap[0], "slab2": ap[1], "slab3": ap[2], "extra_km": ap[3]})
        cells.append({**base, "service": "rental",
                      "slab1": rn[0], "slab2": rn[1], "extra_km": rn[2], "extra_hr": rn[3]})
        cells.append({**base, "service": "outstation",
                      "extra_km": os_[0], "min_km_day": os_[1],
                      "driver_allow": os_[2], "night_charge": os_[3]})

assert len(cells) == 99, len(cells)

api, email, password, client_id = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
def call(path, body, token=None):
    req = urllib.request.Request(api + path, method="POST",
        data=json.dumps(body).encode(), headers={"Content-Type": "application/json",
        **({"Authorization": "Bearer " + token} if token else {})})
    with urllib.request.urlopen(req) as r: return json.loads(r.read())

tok = call("/admin/v1/auth/login", {"email": email, "password": password})["token"]
out = call("/admin/v1/corporate/rate-cards/ingest",
           {"client_id": client_id, "effective_from": "2026-06-29", "cells": cells}, tok)
print("ingest:", out)
