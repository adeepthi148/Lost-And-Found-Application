
// ==========================================
// LOST AND FOUND - ADMIN DASHBOARD
// ==========================================


// 1. ADMIN AUTHENTICATION

const adminToken = localStorage.getItem('adminToken');

let adminDetails = {};

try {
    adminDetails = JSON.parse(
        localStorage.getItem('adminDetails') || '{}'
    );
} catch (error) {
    console.error('Admin details error:', error);
}

const API_URL = 'http://localhost:3000/api/admin';

if (!adminToken) {
    window.location.replace('index.html');
}


// ==========================================
// 2. COMMON API FUNCTION
// ==========================================

async function adminFetch(endpoint, options = {}) {

    const response = await fetch(`${API_URL}${endpoint}`, {
        ...options,
        headers: {
            ...(options.headers || {}),
            'Authorization': `Bearer ${adminToken}`,
            'Content-Type': 'application/json'
        }
    });

    const responseText = await response.text();

    let data = {};

    try {
        data = responseText ? JSON.parse(responseText) : {};
    } catch (error) {
        throw new Error('Invalid server response.');
    }

    if (response.status === 401 || response.status === 403) {

        localStorage.removeItem('adminToken');
        localStorage.removeItem('adminDetails');

        alert('Your admin session has expired. Please log in again.');

        window.location.replace('index.html');

        throw new Error('Admin authentication failed.');
    }

    if (!response.ok) {
        throw new Error(data.message || 'Request failed.');
    }

    return data;
}


// ==========================================
// 3. DISPLAY ADMIN DETAILS
// ==========================================

function displayAdminDetails() {

    const nameElement = document.getElementById('adminName');
    const emailElement = document.getElementById('adminEmail');

    if (nameElement) {
      nameElement.textContent = 'Admin';
    }

    if (emailElement) {
        emailElement.textContent =
            adminDetails.email || '';
    }
}


// ==========================================
// 4. LOAD DASHBOARD STATISTICS
// ==========================================

async function loadDashboardStats() {

    try {

        const data = await adminFetch('/stats');
        const stats = data.statistics || {};

        document.getElementById('totalUsers').textContent =
            stats.total_users ?? 0;

        document.getElementById('totalItems').textContent =
            stats.total_items ?? 0;

        document.getElementById('totalLost').textContent =
            stats.total_lost ?? 0;

        document.getElementById('totalFound').textContent =
            stats.total_found ?? 0;

    } catch (error) {

        console.error('Statistics error:', error);
    }
}


// ==========================================
// 5. LOAD USERS
// ==========================================

async function loadUsers() {

    const tableBody =
        document.getElementById('usersTableBody');

    if (!tableBody) return;

    try {

        tableBody.innerHTML =
            '<tr><td colspan="5">Loading users...</td></tr>';

        const data = await adminFetch('/users');
        const users = data.users || [];

        if (users.length === 0) {

            tableBody.innerHTML =
                '<tr><td colspan="5">No users found.</td></tr>';

            return;
        }

        tableBody.innerHTML = '';

        users.forEach(user => {

            const row = document.createElement('tr');

            const values = [
                user.user_id ?? user.id,
                user.name,
                user.email,
                user.role || 'USER'
            ];

            values.forEach(value => {

                const cell = document.createElement('td');
                cell.textContent = value ?? '';

                row.appendChild(cell);
            });

            const actionCell = document.createElement('td');

            const deleteButton =
                document.createElement('button');

            deleteButton.textContent = 'Delete';
            deleteButton.className = 'delete-btn';

            deleteButton.addEventListener('click', () => {
                deleteUser(user.user_id ?? user.id);
            });

            actionCell.appendChild(deleteButton);
            row.appendChild(actionCell);
            tableBody.appendChild(row);
        });

        searchUsers();

    } catch (error) {

        console.error('Users loading error:', error);

        tableBody.innerHTML =
            '<tr><td colspan="5">Unable to load users. Check the server console.</td></tr>';
    }
}


// ==========================================
// 6. LOAD LOST AND FOUND REPORTS SEPARATELY
// ==========================================

async function loadItems() {

    const lostTable =
        document.getElementById('lostItemsTableBody');

    const foundTable =
        document.getElementById('foundItemsTableBody');

    if (!lostTable || !foundTable) {
        console.error('Lost or found report table was not found.');
        return;
    }

    lostTable.innerHTML =
        '<tr><td colspan="8">Loading lost reports...</td></tr>';

    foundTable.innerHTML =
        '<tr><td colspan="8">Loading found reports...</td></tr>';

    try {

        const data = await adminFetch('/items');
        const items = data.items || [];

        const lostItems = [];
        const foundItems = [];

        items.forEach(item => {

            // Identify whether the report is lost or found.
            const type = String(
                item.item_type ||
                item.type ||
                item.status ||
                ''
            ).toLowerCase();

            if (type.includes('lost')) {
                lostItems.push(item);
            } else if (type.includes('found')) {
                foundItems.push(item);
            }

        });

        // Display lost reports
        displayItems(lostItems, lostTable, 'lost');

        // Display found reports
        displayItems(foundItems, foundTable, 'found');

    } catch (error) {

        console.error('Items loading error:', error);

        lostTable.innerHTML =
            '<tr><td colspan="8">Unable to load lost reports.</td></tr>';

        foundTable.innerHTML =
            '<tr><td colspan="8">Unable to load found reports.</td></tr>';
    }
}

// LOAD ADMIN RECOVERY REPORTS
async function loadRecoveryReports() {
    const tbody = document.getElementById('recoveryTableBody');

    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="9">Loading recovery reports...</td></tr>';

    try {
        const data = await adminFetch('/recoveries');
        const recoveries = data.recoveries || [];

        tbody.innerHTML = '';

        if (recoveries.length === 0) {
            tbody.innerHTML = '<tr><td colspan="9">No recovery reports found.</td></tr>';
            return;
        }

        recoveries.forEach(recovery => {
            const row = document.createElement('tr');

            const values = [
                recovery.recovery_id,
                recovery.lost_title,
                recovery.found_title,
                recovery.lost_reported_by,
                recovery.found_reported_by,
                Number(recovery.owner_confirmed) === 1 ? 'Yes' : 'No',
                Number(recovery.finder_confirmed) === 1 ? 'Yes' : 'No',
                recovery.recovery_status,
                recovery.created_at
                    ? new Date(recovery.created_at).toLocaleString()
                    : 'N/A'
            ];

            values.forEach(value => {
                const cell = document.createElement('td');
                cell.textContent = value ?? 'N/A';
                row.appendChild(cell);
            });

            tbody.appendChild(row);
        });

    } catch (error) {
        console.error('Error loading recovery reports:', error);
        tbody.innerHTML =
            '<tr><td colspan="9">Failed to load recovery reports.</td></tr>';
    }
}


// ==========================================
// 7. DISPLAY REPORTS IN TABLE
// ==========================================

function displayItems(items, tableBody, type) {

    if (items.length === 0) {

        tableBody.innerHTML =
            `<tr><td colspan="8">No ${type} reports found.</td></tr>`;

        return;
    }

    tableBody.innerHTML = '';

    items.forEach(item => {

        const row = document.createElement('tr');

        const itemId = item.item_id ?? item.id;

        const values = [
            itemId,
            item.item_name ?? item.title,
            item.description,
            item.location,
            item.item_type ?? item.status ?? type,
            item.reported_by ?? item.user_name ?? item.name ?? 'N/A',
            item.reporter_email ?? item.contact_email ?? item.email ?? 'N/A'
        ];

        values.forEach(value => {

            const cell = document.createElement('td');
            cell.textContent = value ?? '';

            row.appendChild(cell);
        });

        const actionCell = document.createElement('td');

        const deleteButton =
            document.createElement('button');

        deleteButton.textContent = 'Delete';
        deleteButton.className = 'delete-btn';

        deleteButton.addEventListener('click', () => {
            deleteItem(itemId);
        });

        actionCell.appendChild(deleteButton);
        row.appendChild(actionCell);

        tableBody.appendChild(row);
    });

}


// ==========================================
// 8. DELETE USER
// ==========================================

async function deleteUser(userId) {

    const confirmDelete = confirm(
        'Are you sure you want to delete this user and their reports?'
    );

    if (!confirmDelete) return;

    try {

        const data = await adminFetch(
            `/users/${encodeURIComponent(userId)}`,
            {
                method: 'DELETE'
            }
        );

        alert(data.message || 'User deleted successfully!');

        await refreshDashboard();

    } catch (error) {

        console.error('Delete user error:', error);
        alert(error.message || 'Unable to delete user.');
    }
}


// ==========================================
// 9. DELETE LOST OR FOUND ITEM
// ==========================================

async function deleteItem(itemId) {

    const confirmDelete = confirm(
        'Are you sure you want to permanently delete this report?'
    );

    if (!confirmDelete) return;

    try {

        const data = await adminFetch(
            `/items/${encodeURIComponent(itemId)}`,
            {
                method: 'DELETE'
            }
        );

        alert(data.message || 'Item deleted successfully!');

        await refreshDashboard();

    } catch (error) {

        console.error('Delete item error:', error);
        alert(error.message || 'Unable to delete item.');
    }
}


// ==========================================
// 10. SEARCH USERS
// ==========================================

function searchUsers() {

    const searchInput =
        document.getElementById('userSearch');

    if (!searchInput) return;

    const searchValue = searchInput.value.toLowerCase();

    document.querySelectorAll('#usersTableBody tr').forEach(row => {

        row.style.display =
            row.textContent.toLowerCase().includes(searchValue)
                ? ''
                : 'none';
    });
}


// ==========================================
// 11. SEARCH LOST REPORTS
// ==========================================

function searchLostItems() {

    const searchInput =
        document.getElementById('itemSearch');

    if (!searchInput) return;

    const searchValue = searchInput.value.toLowerCase();

    document.querySelectorAll('#lostItemsTableBody tr').forEach(row => {

        row.style.display =
            row.textContent.toLowerCase().includes(searchValue)
                ? ''
                : 'none';
    });
}


// ==========================================
// 12. SEARCH FOUND REPORTS
// ==========================================

function searchFoundItems() {

    const searchInput =
        document.getElementById('foundSearch');

    if (!searchInput) return;

    const searchValue = searchInput.value.toLowerCase();

    document.querySelectorAll('#foundItemsTableBody tr').forEach(row => {

        row.style.display =
            row.textContent.toLowerCase().includes(searchValue)
                ? ''
                : 'none';
    });
}


// ==========================================
// 13. ADMIN LOGOUT
// ==========================================

async function logoutAdmin() {

    const confirmLogout = confirm(
        'Are you sure you want to logout?'
    );

    if (!confirmLogout) return;

    try {

        await adminFetch('/logout', {
            method: 'POST'
        });

    } catch (error) {

        console.error('Logout error:', error);

    } finally {

        localStorage.removeItem('adminToken');
        localStorage.removeItem('adminDetails');

        window.location.replace('index.html');
    }
}


// ==========================================
// 14. REFRESH DASHBOARD
// ==========================================

async function refreshDashboard() {

    await Promise.all([
        loadDashboardStats(),
        loadUsers(),
        loadItems()
    ]);
}


// ==========================================
// 15. INITIALIZE DASHBOARD
// ==========================================

document.addEventListener('DOMContentLoaded', () => {

    displayAdminDetails();

    refreshDashboard();

    // Logout
    const logoutButton =
        document.getElementById('logoutBtn');

    if (logoutButton) {
        logoutButton.addEventListener('click', logoutAdmin);
    }

    // Search users
    const userSearch =
        document.getElementById('userSearch');

    if (userSearch) {
        userSearch.addEventListener('input', searchUsers);
    }

    // Search lost reports
    const itemSearch =
        document.getElementById('itemSearch');

    if (itemSearch) {
        itemSearch.addEventListener('input', searchLostItems);
    }

    // Search found reports
    const foundSearch =
        document.getElementById('foundSearch');

    if (foundSearch) {
        foundSearch.addEventListener('input', searchFoundItems);
    }

});
