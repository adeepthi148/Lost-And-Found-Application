
function show(section) {
    document.querySelectorAll("#login, #signup, #forgot, #admin-login")
        .forEach(div => div.hidden = true);

    const selected = document.getElementById(section);

    if (selected) {
        selected.hidden = false;
    }
}

// STUDENT SIGNUP
async function save() {
    const name = document.getElementById("name").value.trim();
    const email = document.getElementById("se").value.trim();
    const password = document.getElementById("sp").value;

    if (!name || !email || !password) {
        alert("Please fill all fields.");
        return;
    }

    try {
        const response = await fetch("http://localhost:3000/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, email, password })
        });

        const data = await response.json();

        if (!response.ok) {
            alert(data.message || "Registration failed.");
            return;
        }

        alert("Registration successful! Please login.");

        document.getElementById("name").value = "";
        document.getElementById("se").value = "";
        document.getElementById("sp").value = "";

        show("login");

    } catch (error) {
        console.error(error);
        alert("Cannot connect to server. Please start the backend.");
    }
}

// STUDENT LOGIN
async function check() {
    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("pass").value;

    if (!email || !password) {
        alert("Please enter email and password.");
        return;
    }

    try {
        const response = await fetch("http://localhost:3000/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password })
        });

        const data = await response.json();

        if (!response.ok) {
            alert(data.message || "Login failed.");
            return;
        }

        localStorage.setItem("user", JSON.stringify(data.user));

        window.location.href = "dashboard.html";

    } catch (error) {
        console.error(error);
        alert("Cannot connect to server. Please start the backend.");
    }
}
