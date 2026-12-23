#!/bin/bash

# Frontend-Backend Connection Diagnostic Script

echo "🔍 Checking Frontend-Backend Connection..."
echo "=========================================="
echo ""

# Colors
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Check if backend services are running
echo "1️⃣  Checking Backend Services..."
echo ""

# User Service (port 3001)
if nc -zv localhost 3001 2>&1 | grep -q succeeded; then
    echo -e "${GREEN}✓${NC} user-service running on port 3001"
else
    echo -e "${RED}✗${NC} user-service NOT running on port 3001"
    echo "  Start with: cd request-management-backend && make dev-user"
fi

# Core Service (port 3002)
if nc -zv localhost 3002 2>&1 | grep -q succeeded; then
    echo -e "${GREEN}✓${NC} core-service running on port 3002"
else
    echo -e "${RED}✗${NC} core-service NOT running on port 3002"
    echo "  Start with: cd request-management-backend && make dev-core"
fi

# External Service (port 3003)
if nc -zv localhost 3003 2>&1 | grep -q succeeded; then
    echo -e "${GREEN}✓${NC} external-service running on port 3003"
else
    echo -e "${YELLOW}⚠${NC}  external-service NOT running on port 3003"
    echo "  Only needed for outside integrations (API keys, MCP)."
    echo "  Start with: cd request-management-backend && make dev-external"
fi

echo ""
echo "2️⃣  Checking Frontend Configuration..."
echo ""

# Check if .env.local or .env exists
if [ -f ".env.local" ]; then
    echo -e "${GREEN}✓${NC} .env.local found"
    grep -E "USER_SERVICE_URL|CORE_SERVICE_URL" .env.local || echo "  (using defaults)"
elif [ -f ".env" ]; then
    echo -e "${GREEN}✓${NC} .env found"
    grep -E "USER_SERVICE_URL|CORE_SERVICE_URL" .env || echo "  (using defaults)"
else
    echo -e "${YELLOW}⚠${NC}  No .env file - using defaults:"
    echo "    USER_SERVICE_URL = http://localhost:3001"
    echo "    CORE_SERVICE_URL = http://localhost:3002"
fi

echo ""
echo "3️⃣  Testing API Endpoints..."
echo ""

# Test user-service health
echo "Testing user-service /api/v1/health..."
RESPONSE=$(curl -s -w "\n%{http_code}" http://localhost:3001/api/v1/health 2>&1)
HTTP_CODE=$(echo "$RESPONSE" | tail -n1)
BODY=$(echo "$RESPONSE" | head -n-1)

if [ "$HTTP_CODE" = "200" ]; then
    echo -e "${GREEN}✓${NC} user-service health check passed (HTTP $HTTP_CODE)"
else
    echo -e "${RED}✗${NC} user-service health check failed (HTTP $HTTP_CODE)"
fi

# Test core-service health
echo "Testing core-service /api/v1/health..."
RESPONSE=$(curl -s -w "\n%{http_code}" http://localhost:3002/api/v1/health 2>&1)
HTTP_CODE=$(echo "$RESPONSE" | tail -n1)
BODY=$(echo "$RESPONSE" | head -n-1)

if [ "$HTTP_CODE" = "200" ]; then
    echo -e "${GREEN}✓${NC} core-service health check passed (HTTP $HTTP_CODE)"
else
    echo -e "${RED}✗${NC} core-service health check failed (HTTP $HTTP_CODE)"
fi

# Test external-service health. A warning, not a failure: the screens work
# without it, only outside integrations do not.
echo "Testing external-service /api/v1/health..."
RESPONSE=$(curl -s -w "\n%{http_code}" http://localhost:3003/api/v1/health 2>&1)
HTTP_CODE=$(echo "$RESPONSE" | tail -n1)
BODY=$(echo "$RESPONSE" | head -n-1)

if [ "$HTTP_CODE" = "200" ]; then
    echo -e "${GREEN}✓${NC} external-service health check passed (HTTP $HTTP_CODE)"
else
    echo -e "${YELLOW}⚠${NC}  external-service health check failed (HTTP $HTTP_CODE)"
fi

echo ""
echo "4️⃣  Frontend API Structure..."
echo ""

if [ -d "src/lib/api" ]; then
    echo -e "${GREEN}✓${NC} API directory structure:"
    ls -la src/lib/api/ | grep -E "^d|index.ts|core.ts|types.ts|README"
else
    echo -e "${RED}✗${NC} API directory not found"
fi

echo ""
echo "=========================================="
echo "Summary:"
echo ""
echo "Frontend API uses two services:"
echo "  • user-service (port 3001) - for users, org-units, etc."
echo "  • core-service (port 3002) - for requests, approvals, etc."
echo ""
echo "A third service exists but the frontend never calls it:"
echo "  • external-service (port 3003) - outside systems, API keys, MCP"
echo "    docs: request-management-backend/docs/api/EXTERNAL_API.md"
echo ""
echo "API modules organized by entity:"
echo "  • src/lib/api/requests/"
echo "  • src/lib/api/approvals/"
echo "  • src/lib/api/users/"
echo "  • src/lib/api/org-units/"
echo "  • src/lib/api/audit/"
echo "  • src/lib/api/admin/"
echo "  • src/lib/api/notifications/"
echo ""
echo "To start development:"
echo ""
echo "  # Terminal 1 - Backend user-service"
echo "  cd request-management-backend && make dev-user"
echo ""
echo "  # Terminal 2 - Backend core-service"
echo "  cd request-management-backend && make dev-core"
echo ""
echo "  # Terminal 3 - Backend external-service (optional)"
echo "  cd request-management-backend && make dev-external"
echo ""
echo "  # Terminal 4 - Frontend"
echo "  cd request-management-frontend && yarn dev"
echo ""
