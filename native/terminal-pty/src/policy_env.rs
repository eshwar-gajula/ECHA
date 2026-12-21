use std::ffi::OsString;
use std::path::Path;

// Reconstruct the policy from the working directory. No caller-supplied
// environment names or values are accepted by the helper.
pub fn git_policy_environment(cwd: &Path) -> Vec<(&'static str, OsString)> {
    let fixed = [
        ("GIT_CONFIG_NOSYSTEM", "1"),
        (
            "GIT_CONFIG_GLOBAL",
            if cfg!(windows) { "NUL" } else { "/dev/null" },
        ),
        ("GIT_TERMINAL_PROMPT", "0"),
        ("GIT_NO_LAZY_FETCH", "1"),
        ("GIT_NO_REPLACE_OBJECTS", "1"),
        ("GIT_ATTR_NOSYSTEM", "1"),
        ("GIT_PAGER", "cat"),
    ];
    [
        ("GIT_DIR", cwd.join(".git").into_os_string()),
        ("GIT_WORK_TREE", cwd.as_os_str().to_owned()),
    ]
    .into_iter()
    .chain(
        fixed
            .into_iter()
            .map(|(key, value)| (key, OsString::from(value))),
    )
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn constructs_only_fixed_git_policy() {
        let cwd = Path::new(if cfg!(windows) {
            r"C:\workspace"
        } else {
            "/workspace"
        });
        let values: std::collections::HashMap<_, _> =
            git_policy_environment(cwd).into_iter().collect();
        assert_eq!(values.len(), 9);
        assert_eq!(values["GIT_DIR"], cwd.join(".git").as_os_str());
        assert_eq!(values["GIT_WORK_TREE"], cwd.as_os_str());
        assert_eq!(values["GIT_CONFIG_NOSYSTEM"], "1");
        assert!(!values.contains_key("GIT_EXEC_PATH"));
        assert!(!values.contains_key("PATH"));
    }
}
