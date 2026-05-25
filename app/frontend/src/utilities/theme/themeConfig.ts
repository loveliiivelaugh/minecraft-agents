import { colors } from "@mui/material";
import { alpha } from "@mui/material/styles";

// Theme Configuration file to be used in multiple front end ...
// ... microservices applications to maintain consistent theme ...
// ... across all applications. 

const themeConfig = {
    // Light theme
    light: {
        palette: {
            type: "light",
            primary: {
                main: "#007acc",
                light: "#2893e0",
                dark: "#005a9e",
                contrastText: "#fff",
            },
            secondary: {
                main: "#252526",
                light: "#3c3c3c",
                dark: "#1e1e1e",
                contrastText: "#fff",
            },
            background: {
                default: "#f3f3f3",
                paper: "#ffffff",
            },
            text: {
                primary: colors.grey["900"],
                secondary: colors.grey["700"],
                disabled: colors.grey["500"],
            },
            divider: alpha(colors.grey[900], 0.2),
            action: {
                active: alpha(colors.grey[900], 0.54),
                hover: alpha(colors.grey[900], 0.04),
                selected: alpha(colors.grey[900], 0.08),
                disabled: alpha(colors.grey[900], 0.26),
                disabledBackground: alpha(colors.grey[900], 0.12),
            },
            contrastThreshold: 3,
            info: {
                main: "#50AAFF",
                contrastText: "#fff",
            }
        },
    },

    // Dark theme
    dark: {
        border: {
            default: "1px solid #333",
            hover: "1px solid #777",
            active: "1px solid #999",
            main: "1px solid rgba(80, 170, 255, 0.8)",
        },
        palette: {
            type: "dark",
            divider: alpha(colors.grey[900], 0.8),
            primary: {
                main: "#007acc",
                light: "#2893e0",
                dark: "#005a9e",
                contrastText: "#fff",
            },
            secondary: {
                main: "#252526",
                light: "#3c3c3c",
                dark: "#1e1e1e",
                contrastText: "#fff",
            },
            background: {
                default: "#1e1e1e",
                paper: "#252526",
            },
            text: {
                primary: "#cccccc",
                secondary: "#858585",
                disabled: "#6a6a6a",
            },
            button: {
                primary: colors.blueGrey["50"],
                secondary: colors.blueGrey["50"],
                disabled: colors.grey["300"],
            },
            info: {
                main: "#4fc1ff",
                contrastText: colors.grey["100"],
            }

        },
    },

    // Values for both themes
    common: {
        typography: {
            fontFamily: '"Roboto", "Helvetica", "Arial", sans-serif',
            h1: {
                fontSize: "3.2em",
                lineHeight: 1.1,
                fontWeight: 700,
            },
            // Add more typography variants as needed
            button: {
                textTransform: "none", // Ensures buttons are not all caps by default
                fontWeight: 600,
            },
        },
        breakpoints: {
            values: {
                xs: 0,
                sm: 600,
                md: 960,
                lg: 1200,
                xl: 1920,
            },
        },
        // Override component styles
        overrides: {
            // Global styles
            MuiCssBaseline: {
                "@global": {
                    "#root": {
                        // Flex column that is height
                        // of viewport so that footer
                        // can push self to bottom by
                        // with auto margin-top
                        minHeight: "100vh",
                        display: "flex",
                        flexDirection: "column",
                        // Prevent child elements from
                        // shrinking when content
                        // is taller than the screen
                        // (quirk of flex parent)
                        "& > *": {
                            flexShrink: 0,
                        },
                    },
                },
            },
        },
    },
};

export { themeConfig };
