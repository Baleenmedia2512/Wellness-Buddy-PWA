-- Migration: add_coach_portfolio_testimonial_likes
-- Per-coach heart/like selection for which Team Testimony cards appear on
-- that coach's Digital Portfolio public website (What We Do / What We Say).
--
-- Run ONCE. Forward-only.

CREATE TABLE IF NOT EXISTS coach_portfolio_testimonial_likes_table (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  coach_id INT NOT NULL,
  member_user_id INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_coach_member_like (coach_id, member_user_id),
  INDEX idx_coach_likes (coach_id)
);
