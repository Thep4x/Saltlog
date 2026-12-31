use crate::{
    app_dir,
    archive::{lock_file, replace_file},
};
use serde_json::{Map, Value};
use std::{fs, io, path::Path};

pub(crate) const FILE: &str = "ui-preferences.json";
pub(crate) const LOCK: &str = "ui-preferences.lock";

type Preferences = Map<String, Value>;

#[derive(serde::Serialize)]
pub(crate) struct PreferencesSnapshot {
    preferences: Preferences,
}

fn valid(key: &str, value: &Value) -> bool {
    let text = value.as_str().unwrap_or_default();
    match key {
        "theme" => matches!(text, "dark" | "light" | "business" | "pinkblue" | "system"),
        "lang" => matches!(text, "zh" | "en" | "ja"),
        "entryCollapsed"
        | "periodRecordsExpanded"
        | "swipeEnabled"
        | "soundEnabled"
        | "autoUpdateCheck"
        | "customEnabled"
        | "syncCollapsed" => value.is_boolean(),
        "entryDayOffset" => value.as_u64().is_some_and(|days| days <= 7),
        "trendModuleOrder" => value.as_array().is_some_and(|order| {
            order.len() == 4
                && ["composite", "overview", "comparison", "detail"]
                    .iter()
                    .all(|id| order.iter().any(|value| value.as_str() == Some(*id)))
        }),
        "trendChartType" | "overallChartType" => matches!(text, "line" | "bar"),
        "trendYearChartType" => matches!(text, "stripe" | "heatmap" | "line" | "bar"),
        "overallYearChartType" => matches!(text, "year" | "line" | "bar"),
        "yearChartMode" => matches!(text, "stripe" | "heatmap"),
        "overallScoring" => matches!(
            text,
            "equal" | "wellbeing" | "output" | "rhythm" | "baseline" | "stability"
        ),
        "compareMetrics" => value.as_array().is_some_and(|metrics| {
            use crate::custom_status::valid_id;
            metrics.iter().all(|metric| {
                metric.as_str().is_some_and(|key| {
                    matches!(
                        key,
                        "mental" | "physical" | "anxiety" | "work" | "study" | "free"
                    ) || valid_id(key)
                        || key
                            .split_once(':')
                            .is_some_and(|(id, option)| valid_id(id) && valid_id(option))
                })
            })
        }),
        _ => false,
    }
}

fn update(dir: &Path, mut input: Preferences, migrate: bool) -> io::Result<PreferencesSnapshot> {
    input.retain(|key, value| valid(key, value));
    let lock = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join(LOCK))?;
    lock_file(&lock)?;
    let path = dir.join(FILE);
    let (previous, corrupted) = match fs::read(&path) {
        Ok(raw) => match serde_json::from_slice::<Preferences>(&raw) {
            Ok(parsed) => (Some(parsed), false),
            Err(_) => (None, true),
        },
        Err(err) if err.kind() == io::ErrorKind::NotFound => (None, false),
        Err(err) => return Err(err),
    };
    if migrate && previous.is_some() {
        input.clear();
    }
    let mut preferences = previous.unwrap_or_default();
    if corrupted
        || input
            .iter()
            .any(|(key, value)| preferences.get(key) != Some(value))
    {
        preferences.extend(input);
        replace_file(&path, &serde_json::to_string(&preferences)?)?;
    }
    Ok(PreferencesSnapshot { preferences })
}

#[cfg(not(target_os = "android"))]
pub(crate) fn startup_theme(dir: &Path) -> Option<String> {
    let raw = fs::read(dir.join(FILE)).ok()?;
    let preferences: Preferences = serde_json::from_slice(&raw).ok()?;
    let theme = preferences
        .get("theme")
        .filter(|value| valid("theme", value))?;
    theme.as_str().map(str::to_owned)
}

async fn update_preferences(
    app: tauri::AppHandle,
    input: Preferences,
    migrate: bool,
) -> Result<PreferencesSnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        update(&app_dir(&app)?, input, migrate).map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn load_ui_preferences(
    app: tauri::AppHandle,
    legacy: Preferences,
) -> Result<PreferencesSnapshot, String> {
    update_preferences(app, legacy, true).await
}

#[tauri::command]
pub(crate) async fn save_ui_preferences(
    app: tauri::AppHandle,
    changes: Preferences,
) -> Result<(), String> {
    update_preferences(app, changes, false).await.map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn migrates_once_and_merges_independent_ui_changes() {
        let dir = tempfile::tempdir().unwrap();
        let legacy = json!({"theme": "business", "lang": "ja", "yearChartMode": "heatmap", "passphrase": "ignored"});
        let migrated = update(dir.path(), legacy.as_object().unwrap().clone(), true).unwrap();
        assert_eq!(migrated.preferences.len(), 3);
        let change = json!({"theme": "dark", "entryCollapsed": true});
        update(dir.path(), change.as_object().unwrap().clone(), false).unwrap();
        let stale = json!({"theme": "light", "lang": "en"});
        let restored = update(dir.path(), stale.as_object().unwrap().clone(), true).unwrap();
        assert_eq!(
            json!(restored.preferences),
            json!({
                "theme": "dark", "lang": "ja", "yearChartMode": "heatmap", "entryCollapsed": true
            })
        );
    }

    #[test]
    fn comparison_accepts_custom_questions_and_choices_by_id() {
        let id = "a".repeat(32);
        let key = format!("{id}:{}", "b".repeat(32));
        assert!(valid("compareMetrics", &json!(["mental", id, key])));
        assert!(!valid("compareMetrics", &json!([format!("{id}:bad")])));
        assert!(!valid("compareMetrics", &json!(["unknown"])));
    }

    #[test]
    fn restores_each_new_scoring_method() {
        let dir = tempfile::tempdir().unwrap();
        for method in [
            "equal",
            "wellbeing",
            "output",
            "rhythm",
            "baseline",
            "stability",
        ] {
            let change = json!({"overallScoring": method});
            update(dir.path(), change.as_object().unwrap().clone(), false).unwrap();
            let restored = update(dir.path(), Preferences::new(), true).unwrap();
            assert_eq!(restored.preferences["overallScoring"], json!(method));
        }
    }

    #[test]
    fn keeps_settings_and_module_order_local_to_each_device() {
        let desktop = tempfile::tempdir().unwrap();
        let android = tempfile::tempdir().unwrap();
        let desktop_prefs = json!({
            "soundEnabled": false, "syncCollapsed": true, "entryDayOffset": 1,
            "trendModuleOrder": ["detail", "comparison", "composite", "overview"]
        });
        let android_prefs = json!({
            "soundEnabled": true, "syncCollapsed": false, "entryDayOffset": 7,
            "trendModuleOrder": ["overview", "composite", "comparison", "detail"]
        });
        for (device, preferences) in [(&desktop, &desktop_prefs), (&android, &android_prefs)] {
            update(
                device.path(),
                preferences.as_object().unwrap().clone(),
                false,
            )
            .unwrap();
        }
        let invalid = json!({
            "trendModuleOrder": ["detail", "detail", "composite", "overview"],
            "entryDayOffset": 8
        });
        update(desktop.path(), invalid.as_object().unwrap().clone(), false).unwrap();
        for bad_offset in [json!(-1), json!(1.5), json!("1"), json!(null)] {
            update(
                desktop.path(),
                json!({ "entryDayOffset": bad_offset })
                    .as_object()
                    .unwrap()
                    .clone(),
                false,
            )
            .unwrap();
        }
        for (device, expected) in [(&desktop, desktop_prefs), (&android, android_prefs)] {
            let restored = update(device.path(), Preferences::new(), true).unwrap();
            assert_eq!(json!(restored.preferences), expected);
        }
    }

    #[test]
    fn recovers_from_corrupted_preferences_file() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(FILE), "{broken json").unwrap();
        let fallback = json!({"theme": "dark", "lang": "en"});
        let restored = update(dir.path(), fallback.as_object().unwrap().clone(), true).unwrap();
        assert_eq!(json!(restored.preferences), fallback);
        let saved: Preferences =
            serde_json::from_slice(&fs::read(dir.path().join(FILE)).unwrap()).unwrap();
        assert_eq!(json!(saved), fallback);
    }
}
