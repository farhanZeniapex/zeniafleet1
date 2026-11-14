#!/bin/bash
# Run one SQL statement on the LOCAL docker database (tab-separated output).
API="$(cd "$(dirname "$0")/../../.." && pwd)"
docker exec pulpit_fleet_mysql mysql -ufleetops -p"$(grep '^DB_PASS=' "$API/.env" | cut -d= -f2-)" pulpit_fleet_ops -e "$1" 2>/dev/null
