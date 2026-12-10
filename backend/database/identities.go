package database

import (
	"github.com/threatwinds/go-sdk/catcher"
	"gorm.io/gorm"
)

func BackfillIdentities(db *gorm.DB) error {
	var conflicts []struct {
		Email    string
		Accounts int
	}
	if err := db.Raw(`
		SELECT lower(btrim(email)) AS email, count(DISTINCT password_hash) AS accounts
		FROM "user"
		WHERE identity_id IS NULL AND password_hash IS NOT NULL AND password_hash <> ''
		GROUP BY lower(btrim(email))
		HAVING count(DISTINCT password_hash) > 1`).Scan(&conflicts).Error; err != nil {
		return err
	}
	for _, c := range conflicts {
		catcher.Warn("same email, different passwords across tenants: one will be kept for the shared identity",
			map[string]any{"email": c.Email, "distinct_passwords": c.Accounts})
	}

	return db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec(`
			INSERT INTO identity (id, email, password_hash, created_at, updated_at)
			SELECT gen_random_uuid(), email, password_hash, now(), now()
			FROM (
				SELECT lower(btrim(email)) AS email, password_hash,
				       row_number() OVER (
				           PARTITION BY lower(btrim(email))
				           ORDER BY (password_hash IS NOT NULL AND password_hash <> '') DESC,
				                    (status = 'active') DESC,
				                    updated_at DESC
				       ) AS rn
				FROM "user"
				WHERE identity_id IS NULL
			) ranked
			WHERE rn = 1
			ON CONFLICT (email) DO NOTHING`).Error; err != nil {
			return err
		}
		res := tx.Exec(`
			UPDATE "user" u SET identity_id = i.id
			FROM identity i
			WHERE u.identity_id IS NULL AND i.email = lower(btrim(u.email))`)
		if res.Error != nil {
			return res.Error
		}
		// An account keeps a copy of the identity's password for what still reads it there. Those that
		// had one of their own take the identity's, so that the copies agree from the start.
		if err := tx.Exec(`
			UPDATE "user" u SET password_hash = i.password_hash
			FROM identity i
			WHERE u.identity_id = i.id
			  AND u.password_hash IS NOT NULL AND u.password_hash <> ''
			  AND i.password_hash IS NOT NULL
			  AND u.password_hash IS DISTINCT FROM i.password_hash`).Error; err != nil {
			return err
		}
		if res.RowsAffected > 0 {
			catcher.Info("linked user accounts to identities", map[string]any{"accounts": res.RowsAffected})
		}
		return nil
	})
}
